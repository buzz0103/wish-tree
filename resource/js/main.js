document.addEventListener('DOMContentLoaded', () => {
    // 카드 좌표는 로비 사진에서 트리 둘레만 자른 영역(1080x1520) 기준
    const SCENE_WIDTH = 1080;
    const SCENE_HEIGHT = 1520;
    const STAGE_LEFT = 1323;
    const LOBBY_WIDTH = 2688;
    const TREE_CENTER = 540;
    const MAX_WISHES = 5;
    const MAX_TEXT = 60;
    const MAX_NAME = 10;
    const DRAG_THRESHOLD = 6;
    // 트리가 한 바퀴 도는 장면 묶음과, 장면 한 장이 놓이는 자리(무대 좌표)
    const SPIN_COUNT = 120;
    const SPIN_PARTS = 5;
    const SPIN_FRAME = {x: -19.5, y: 3.25, width: 1152, height: 1545.5};
    const SPIN_PATH = `resource/data/${matchMedia('(max-width: 767px)').matches ? 'spin-small' : 'spin'}`;
    // 장면 속 오너먼트가 실제로 움직이는 각도의 비율
    const SURFACE_RATE = 0.6;
    const TURN_PER_UNIT = 0.28;
    const HIDE_DEPTH = 0.12;
    const MAX_ZOOM = 3;
    const WHEEL_GAP = 250;
    const START = {x: TREE_CENTER, y: 1040};
    const IS_LOCAL = ['localhost', '127.0.0.1', ''].includes(location.hostname);
    // Supabase 공개 접속 정보 (공개용 키라 페이지에 있어도 괜찮다. secret 키는 절대 넣지 않는다)
    const SUPABASE_URL = 'https://gezrcucmnozyeoxscwfj.supabase.co';
    const SUPABASE_KEY = 'sb_publishable_BhzoDVjWlphkLcK_0oOyBQ_Hcxh1kvg';
    const IMAGE_BUCKET = 'wish-images';
    const MAX_IMAGE_SIDE = 1280;
    const MAX_IMAGE_BYTES = 1000000;
    const MAX_SOURCE_BYTES = 30000000;

    const find = (name) => document.querySelector(`[data-${name}]`);
    const form = find('form');
    const textInput = document.querySelector('#wish-text');
    const nameInput = document.querySelector('#wish-name');
    const makeButton = find('make');
    const stage = find('stage');
    const lobby = find('lobby');
    const zoomLayer = find('zoom');
    const tagLayer = find('tags');
    const list = find('list');
    const dialog = find('dialog');
    const toast = find('toast');
    const undoButton = find('undo');
    const saveButton = find('save');
    const imageField = find('image-field');
    const imageInput = find('image-input');
    const imagePick = find('image-pick');
    const imageDrop = find('image-drop');
    const imagePreview = find('image-preview');
    const detailImage = find('detail-image');
    const guideText = matchMedia('(hover: hover)').matches ? '드래그로 돌리고, 휠로 확대해 보세요.' : '끌면 돌고, 두 손가락으로 확대돼요.';
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

    const wishesByUser = new Map();
    let store = null;
    let downloads = null;
    let isOwner = false;
    let isReady = false;
    let canWrite = false;
    let pending = null;
    let drag = null;
    let keyTarget = null;
    let keyTimer = 0;
    let rotation = 0;
    let spin = null;
    // x, y는 로비 크기에 대한 비율
    let zoom = {scale: 1, x: 0, y: 0};
    let pinch = null;
    let wheelMode = '';
    let wheelTime = 0;
    let turnFrame = 0;
    let turnTarget = null;
    let drawFrame = 0;
    let drawTree = null;
    let ignoreClick = false;
    let openKey = null;
    let removedWish = null;
    let toastTimer = 0;
    let writeQueue = Promise.resolve();
    // 폼에 붙인 이미지 {blob, type, width, height, url}
    let attachment = null;
    let isPreparing = false;

    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    const getKey = (wish) => `${wish.uid}/${wish.id}`;
    const getName = (wish) => wish.name || '익명';
    const getHash = (text) => [...text].reduce((sum, char) => (sum * 31 + char.codePointAt(0)) >>> 0, 7);
    const getAngle = (wish) => (getHash(`${wish.id}r`) % 11) - 5;
    const isMine = (wish) => Boolean(store) && wish.uid === store.uid;
    const createId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const getAll = () => [...wishesByUser.values()].flat();
    const findWish = (key) => getAll().find((wish) => getKey(wish) === key);

    // 트리를 원뿔로 보고 각도(도)와 높이를 화면 좌표로 바꾼다
    const toRadian = (degree) => degree * Math.PI / 180;
    const getRadius = (height) => 60 + (height - 160) * 0.33;
    const getLift = (height) => (1150 - height) * getRadius(height) / 2800;
    const normalizeAngle = (angle) => ((angle + 180) % 360 + 360) % 360 - 180;
    const projectPoint = (angle, height) => {
        const side = toRadian(normalizeAngle(angle) * SURFACE_RATE);
        const depth = Math.cos(side);
        return {x: TREE_CENTER + getRadius(height) * Math.sin(side), y: height - getLift(height) * depth, depth};
    };
    const unprojectPoint = (x, y) => {
        let height = y;
        let side = 0;
        for (let count = 0; count < 5; count += 1) {
            side = clamp((x - TREE_CENTER) / getRadius(Math.max(height, 100)), -1, 1);
            height = y + getLift(height) * Math.sqrt(1 - side * side);
        }
        return {angle: Math.asin(side) * 180 / Math.PI / SURFACE_RATE, height, depth: Math.sqrt(1 - side * side)};
    };
    const toTreePlace = (x, y) => {
        const point = unprojectPoint(x, y);
        return {angle: Math.round(normalizeAngle(point.angle - rotation) * 10) / 10, height: Math.round(point.height)};
    };

    // 다른 사람이 저장한 값이므로 형식을 확인하고 쓴다
    const readPlace = (item) => {
        if (Number.isFinite(item.angle) && Number.isFinite(item.height)) return {angle: normalizeAngle(item.angle), height: clamp(item.height, 180, 1130)};
        // 회전 기능 이전에 저장한 좌표
        if (Number.isFinite(item.x) && Number.isFinite(item.y)) {
            const {angle, height} = unprojectPoint(item.x, item.y);
            return {angle, height: clamp(height, 180, 1130)};
        }
        return null;
    };

    // 이미지는 그 사람 폴더 안의 파일만 믿는다
    const readImage = (uid, image) => {
        if (!image || typeof image.path !== 'string' || !image.path.startsWith(`${uid}/`) || image.path.length > 120) return null;
        const width = Number(image.width);
        const height = Number(image.height);
        if (!(width > 0 && height > 0)) return null;
        return {path: image.path, width: Math.round(width), height: Math.round(height)};
    };

    const getImageUrl = (wish) => {
        if (wish === pending && wish.attachment) return wish.attachment.url;
        return wish.image && store && store.getImageUrl ? store.getImageUrl(wish.image.path) : '';
    };

    const readWishes = (uid, data) => {
        const items = data && Array.isArray(data.items) ? data.items : [];
        return items.filter((item) => item && typeof item.id === 'string' && typeof item.text === 'string' && readPlace(item)).slice(0, MAX_WISHES).map((item) => ({
            uid,
            id: item.id.slice(0, 40),
            text: item.text.slice(0, MAX_TEXT),
            name: typeof item.name === 'string' ? item.name.slice(0, MAX_NAME) : '',
            ...readPlace(item),
            at: Number.isFinite(item.at) ? item.at : 0,
            image: readImage(uid, item.image)
        }));
    };

    const isOnTree = (x, y) => {
        const {height} = unprojectPoint(x, y);
        return height >= 180 && height <= 1130 && Math.abs(x - TREE_CENTER) <= getRadius(height) * 0.95;
    };

    const setState = (message) => {
        find('state').textContent = message;
    };

    const showToast = (message, canUndo = false) => {
        clearTimeout(toastTimer);
        toast.hidden = false;
        undoButton.hidden = !canUndo;
        find('toast-text').textContent = message;
        toastTimer = setTimeout(() => {
            toast.hidden = true;
        }, canUndo ? 7000 : 4000);
    };

    const updateForm = () => {
        find('count').textContent = `${textInput.value.length} / ${MAX_TEXT}자`;
        makeButton.disabled = !canWrite || !isReady || Boolean(pending) || isPreparing || !textInput.value.trim();
        imagePick.disabled = Boolean(pending) || isPreparing;
        imageDrop.disabled = Boolean(pending);
    };

    const placeNode = (node, {x, y}) => {
        node.style.left = `${x / SCENE_WIDTH * 100}%`;
        node.style.top = `${y / SCENE_HEIGHT * 100}%`;
    };

    const getTagWidth = (depth) => Math.max(0.3, depth ** 0.7);

    // 손에 든 카드는 화면 자리 그대로, 달린 카드는 트리와 함께 돈다
    const placeTag = (node, wish) => {
        const getHeld = () => {
            if (wish === pending) return pending;
            if (drag && drag.moved && drag.node === node) return drag;
            return keyTarget && keyTarget.wish.id === wish.id ? keyTarget : null;
        };
        const moving = getHeld();
        const point = moving ? {x: moving.x, y: moving.y, depth: 1} : projectPoint(wish.angle + rotation, wish.height);
        const isHidden = point.depth < HIDE_DEPTH;
        placeNode(node, point);
        node.style.visibility = isHidden ? 'hidden' : '';
        if (isHidden) return;
        node.style.scale = moving ? '' : `${getTagWidth(point.depth).toFixed(3)} 1`;
        node.style.opacity = moving ? '' : clamp((point.depth - HIDE_DEPTH) / 0.2, 0, 1).toFixed(2);
    };

    const swingTag = (node, angle) => {
        if (!node || reducedMotion.matches) return;
        node.animate([{rotate: `${angle + 16}deg`}, {rotate: `${angle - 11}deg`}, {rotate: `${angle + 6}deg`}, {rotate: `${angle}deg`}], {duration: 900, easing: 'ease-in-out'});
    };

    const createTag = () => {
        const node = document.createElement('button');
        const text = document.createElement('span');
        const image = document.createElement('img');
        node.type = 'button';
        image.className = 'tag_image';
        image.alt = '';
        image.width = 46;
        image.height = 24;
        image.loading = 'lazy';
        image.draggable = false;
        image.hidden = true;
        text.className = 'tag_text';
        node.append(image, text);
        return node;
    };

    const updateTag = (node, wish) => {
        const isPending = wish === pending;
        const isDragging = Boolean(drag) && drag.node === node;
        const imageUrl = getImageUrl(wish);
        const [image, text] = node.children;
        node.className = `tag${imageUrl ? ' tag-image' : ''}${isMine(wish) && canWrite ? ' tag-mine' : ''}${isPending ? ' tag-pending' : ''}${isDragging ? ' tag-drag' : ''}`;
        text.textContent = wish.text;
        if (imageUrl && image.getAttribute('src') !== imageUrl) image.src = imageUrl;
        image.hidden = !imageUrl;
        const help = isPending ? ' 방향키로 옮기고 엔터로 달아요.' : isMine(wish) && canWrite ? ' 내 카드, 방향키로 옮길 수 있어요.' : '';
        node.setAttribute('aria-label', `${getName(wish)}의 소원: ${wish.text}.${imageUrl ? ' 이미지 있음.' : ''}${help}`);
        node.style.rotate = `${getAngle(wish)}deg`;
        placeTag(node, wish);
    };

    const createListItem = () => {
        const item = document.createElement('li');
        const button = document.createElement('button');
        const text = document.createElement('span');
        const name = document.createElement('span');
        button.type = 'button';
        text.className = 'wish_text';
        name.className = 'wish_name';
        button.append(text, name);
        item.append(button);
        return item;
    };

    const updateListItem = (item, wish) => {
        const button = item.firstChild;
        button.className = 'wish';
        button.firstChild.textContent = wish.text;
        button.lastChild.textContent = getName(wish);
    };

    // 바뀐 항목만 고쳐서 포커스가 사라지지 않게 한다
    const syncNodes = (parent, wishes, create, update) => {
        const nodes = new Map([...parent.children].map((node) => [node.dataset.key, node]));
        wishes.forEach((wish, index) => {
            const key = getKey(wish);
            const node = nodes.get(key) || create();
            nodes.delete(key);
            node.dataset.key = key;
            update(node, wish);
            if (parent.children[index] !== node) parent.insertBefore(node, parent.children[index] || null);
        });
        nodes.forEach((node) => node.remove());
    };

    const render = () => {
        const wishes = getAll().sort((a, b) => a.at - b.at);
        syncNodes(tagLayer, pending ? [...wishes, pending] : wishes, createTag, updateTag);
        syncNodes(list, [...wishes].reverse(), createListItem, updateListItem);
        find('total').textContent = wishes.length ? `${wishes.length}개` : '';
        find('empty').hidden = !isReady || wishes.length > 0;
        find('guide-text').textContent = pending ? '카드를 끌거나, 달고 싶은 곳을 눌러 주세요.' : guideText;
        find('cancel').hidden = !pending;
        stage.classList.toggle('stage-placing', Boolean(pending));
        if (openKey && !findWish(openKey)) dialog.close();
        updateForm();
    };

    const getTagNode = (key) => [...tagLayer.children].find((node) => node.dataset.key === key);

    // 같은 문서에 겹쳐 쓰지 않도록 저장을 한 줄로 세운다
    const changeWishes = (uid, change) => {
        const run = async () => {
            const before = wishesByUser.get(uid) || [];
            const after = change(before);
            wishesByUser.set(uid, after);
            render();
            try {
                await store.save(uid, after.map(({uid: owner, ...item}) => item));
                return true;
            } catch (error) {
                wishesByUser.set(uid, before);
                render();
                showToast(error && error.code === 'invalid_argument' ? '이 트리에 쓸 권한이 없어요. 트리 주인에게 요청해 주세요.' : '저장하지 못했어요. 잠시 뒤 다시 해 주세요.');
                return false;
            }
        };
        writeQueue = writeQueue.then(run, run);
        return writeQueue;
    };

    const hangPending = async () => {
        const wish = pending;
        if (!wish) return;
        if (!isOnTree(wish.x, wish.y)) {
            Object.assign(wish, START);
            render();
            showToast('트리 위에 놓아 주세요.');
            return;
        }
        if ((wishesByUser.get(store.uid) || []).length >= MAX_WISHES) {
            showToast(`소원은 한 사람이 ${MAX_WISHES}개까지 달 수 있어요.`);
            return;
        }
        if (wish.uploading) return;
        const hung = {uid: wish.uid, id: wish.id, text: wish.text, name: wish.name, ...toTreePlace(wish.x, wish.y), at: Date.now()};
        if (wish.attachment) {
            wish.uploading = true;
            setState('이미지를 올리고 있어요.');
            try {
                const path = await store.uploadImage(wish.uid, wish.id, wish.attachment);
                hung.image = {path, width: wish.attachment.width, height: wish.attachment.height};
            } catch (error) {
                showToast('이미지를 올리지 못했어요. 잠시 뒤 다시 해 주세요.');
                return;
            } finally {
                wish.uploading = false;
                setState('');
            }
            if (pending !== wish) return;
        }
        pending = null;
        if (await changeWishes(wish.uid, (items) => [...items, hung])) {
            swingTag(getTagNode(getKey(wish)), getAngle(wish));
            form.reset();
            clearAttachment();
            updateForm();
            showToast('소원을 달았어요.');
        } else {
            // 실패하면 쓰던 카드를 그대로 돌려준다
            pending = pending || wish;
            render();
        }
    };

    const moveWish = async (wish, x, y) => {
        if (!isOnTree(x, y)) {
            render();
            showToast('트리 위에 놓아 주세요.');
            return;
        }
        const place = toTreePlace(x, y);
        const saved = await changeWishes(wish.uid, (items) => items.map((item) => item.id === wish.id ? {...item, ...place} : item));
        if (saved) swingTag(getTagNode(getKey(wish)), getAngle(wish));
    };

    const openDetail = (key) => {
        const wish = findWish(key);
        if (!wish) return;
        openKey = key;
        const imageUrl = getImageUrl(wish);
        detailImage.hidden = !imageUrl;
        if (imageUrl) {
            detailImage.width = wish.image.width;
            detailImage.height = wish.image.height;
            detailImage.src = imageUrl;
        }
        find('detail-text').textContent = wish.text;
        find('detail-name').textContent = getName(wish);
        find('remove').hidden = !canWrite || !(isMine(wish) || isOwner);
        dialog.showModal();
    };

    const getPoint = (event) => {
        const rect = stage.getBoundingClientRect();
        return {x: (event.clientX - rect.left) / rect.width * SCENE_WIDTH, y: (event.clientY - rect.top) / rect.height * SCENE_HEIGHT};
    };

    const getSpinIndex = () => Math.round((normalizeAngle(rotation) + 360) / 360 * SPIN_COUNT) % SPIN_COUNT;

    const drawScene = () => {
        drawFrame = 0;
        if (drawTree) drawTree(getSpinIndex());
        getAll().forEach((wish) => {
            const node = getTagNode(getKey(wish));
            if (node) placeTag(node, wish);
        });
    };

    const requestDraw = () => {
        if (!drawFrame) drawFrame = requestAnimationFrame(drawScene);
    };

    const setRotation = (value) => {
        rotation = value;
        requestDraw();
    };

    // 확대해도 로비 바깥의 빈 곳이 보이지 않게 막는다
    const setZoom = (scale, x, y) => {
        zoom = {scale, x: clamp(x, 1 - scale, 0), y: clamp(y, 1 - scale, 0)};
        zoomLayer.style.transform = scale === 1 ? '' : `translate(${zoom.x * 100}%, ${zoom.y * 100}%) scale(${scale})`;
        lobby.classList.toggle('lobby-zoomed', scale > 1);
    };

    const getLobbyPoint = (clientX, clientY) => {
        const rect = lobby.getBoundingClientRect();
        return {x: (clientX - rect.left) / rect.width, y: (clientY - rect.top) / rect.height};
    };

    // start에 있던 곳이 point에 오도록 확대한다
    const zoomTo = (from, scale, start, point) => {
        const next = clamp(scale, 1, MAX_ZOOM);
        const ratio = next / from.scale;
        setZoom(next, point.x - (start.x - from.x) * ratio, point.y - (start.y - from.y) * ratio);
    };

    const resetZoom = () => setZoom(1, 0, 0);

    const stopTurn = () => {
        cancelAnimationFrame(turnFrame);
        turnFrame = 0;
        turnTarget = null;
    };

    const turnTo = (target) => {
        stopTurn();
        if (reducedMotion.matches) {
            setRotation(target);
            return;
        }
        turnTarget = target;
        const from = rotation;
        const startTime = performance.now();
        const step = (time) => {
            const progress = clamp((time - startTime) / 700, 0, 1);
            setRotation(from + (target - from) * (1 - (1 - progress) ** 3));
            if (progress < 1) turnFrame = requestAnimationFrame(step);
            else turnTarget = null;
        };
        turnFrame = requestAnimationFrame(step);
    };

    // 손을 떼면 돌던 속도로 조금 더 돌다 멈춘다
    const coast = (speed) => {
        let lastTime = performance.now();
        let current = clamp(speed, -0.1, 0.1);
        const step = (time) => {
            const elapsed = Math.min(40, Math.max(0, time - lastTime));
            lastTime = time;
            current *= Math.exp(-elapsed / 420);
            setRotation(rotation + current * elapsed);
            if (Math.abs(current) > 0.004) turnFrame = requestAnimationFrame(step);
        };
        turnFrame = requestAnimationFrame(step);
    };

    // 올리기 전에 브라우저에서 줄이고 압축한다 (webp가 안 되면 jpeg)
    const compressImage = async (file) => {
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
        const width = Math.max(1, Math.round(bitmap.width * scale));
        const height = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, width, height);
        context.drawImage(bitmap, 0, 0, width, height);
        bitmap.close();
        const toBlob = (type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));
        let blob = await toBlob('image/webp', 0.8);
        if (!blob || blob.type !== 'image/webp') blob = await toBlob('image/jpeg', 0.82);
        if (blob && blob.size > MAX_IMAGE_BYTES * 0.9) blob = await toBlob(blob.type, 0.6);
        if (!blob || blob.size > MAX_IMAGE_BYTES) throw new Error('too_big');
        return {blob, type: blob.type, width, height, url: URL.createObjectURL(blob)};
    };

    const clearAttachment = () => {
        if (attachment && !(pending && pending.attachment === attachment)) URL.revokeObjectURL(attachment.url);
        attachment = null;
        imagePreview.hidden = true;
        imagePreview.src = 'data:,';
        imageDrop.hidden = true;
        imagePick.textContent = '이미지 고르기';
        updateForm();
    };

    const attachImage = async (file) => {
        if (!file || pending || isPreparing) return;
        if (!file.type.startsWith('image/')) {
            showToast('이미지 파일만 붙일 수 있어요.');
            return;
        }
        if (file.size > MAX_SOURCE_BYTES) {
            showToast('이미지가 너무 커요. 30MB보다 작은 이미지를 골라 주세요.');
            return;
        }
        isPreparing = true;
        imagePick.textContent = '이미지 준비 중…';
        updateForm();
        try {
            const next = await compressImage(file);
            clearAttachment();
            attachment = next;
            imagePreview.src = next.url;
            imagePreview.hidden = false;
            imageDrop.hidden = false;
            imagePick.textContent = '다른 이미지';
        } catch (error) {
            imagePick.textContent = attachment ? '다른 이미지' : '이미지 고르기';
            showToast('이 이미지는 열 수 없어요. 다른 이미지를 골라 주세요.');
        } finally {
            isPreparing = false;
            updateForm();
        }
    };

    imagePick.addEventListener('click', () => imageInput.click());
    imageInput.addEventListener('change', () => {
        attachImage(imageInput.files[0]);
        imageInput.value = '';
    });
    imageDrop.addEventListener('click', () => {
        clearAttachment();
        imagePick.focus();
    });
    // 캡처한 이미지는 소원 칸에 바로 붙여 넣을 수 있다
    textInput.addEventListener('paste', (event) => {
        if (imageField.hidden || !event.clipboardData) return;
        const file = [...event.clipboardData.files].find((item) => item.type.startsWith('image/'));
        if (!file) return;
        event.preventDefault();
        attachImage(file);
    });

    form.addEventListener('input', updateForm);

    form.addEventListener('submit', (event) => {
        event.preventDefault();
        const text = textInput.value.trim();
        if (!text || pending || isPreparing || !canWrite || !isReady) return;
        if ((wishesByUser.get(store.uid) || []).length >= MAX_WISHES) {
            showToast(`소원은 한 사람이 ${MAX_WISHES}개까지 달 수 있어요.`);
            return;
        }
        resetZoom();
        pending = {uid: store.uid, id: createId(), text, name: nameInput.value.trim(), ...START, at: 0, attachment};
        render();
        const node = getTagNode(getKey(pending));
        node.focus({preventScroll: true});
        stage.scrollIntoView({behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'nearest'});
        swingTag(node, getAngle(pending));
    });

    find('cancel').addEventListener('click', () => {
        pending = null;
        render();
        textInput.focus();
    });

    lobby.addEventListener('pointerdown', () => {
        ignoreClick = false;
    }, true);

    tagLayer.addEventListener('pointerdown', (event) => {
        const node = event.target.closest('[data-key]');
        if (!node || event.button !== 0 || !canWrite) return;
        const wish = pending && getKey(pending) === node.dataset.key ? pending : findWish(node.dataset.key);
        if (!wish || !isMine(wish)) return;
        const point = getPoint(event);
        const from = wish === pending ? wish : projectPoint(wish.angle + rotation, wish.height);
        stopTurn();
        drag = {node, wish, startX: event.clientX, startY: event.clientY, offsetX: point.x - from.x, offsetY: point.y - from.y, x: from.x, y: from.y, moved: false};
        node.setPointerCapture(event.pointerId);
    });

    tagLayer.addEventListener('pointermove', (event) => {
        if (!drag) return;
        if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_THRESHOLD) return;
        const point = getPoint(event);
        drag.moved = true;
        drag.x = clamp(point.x - drag.offsetX, 0, SCENE_WIDTH);
        drag.y = clamp(point.y - drag.offsetY, 0, SCENE_HEIGHT);
        drag.node.classList.add('tag-drag');
        drag.node.style.scale = '';
        drag.node.style.opacity = '';
        placeNode(drag.node, drag);
    });

    tagLayer.addEventListener('pointerup', () => {
        if (!drag) return;
        const {wish, moved, x, y} = drag;
        drag = null;
        if (!moved) return;
        ignoreClick = true;
        if (wish === pending) {
            Object.assign(wish, {x, y});
            hangPending();
        } else {
            moveWish(wish, x, y);
        }
    });

    tagLayer.addEventListener('pointercancel', () => {
        drag = null;
        render();
    });

    lobby.addEventListener('pointerdown', (event) => {
        if (drag || event.button !== 0 || event.target.closest('[data-guide]')) return;
        stopTurn();
        spin = {pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, startRotation: rotation, startZoomY: zoom.y, lastX: event.clientX, lastTime: event.timeStamp, speed: 0, moved: false};
    });

    lobby.addEventListener('pointermove', (event) => {
        if (!spin || spin.pointerId !== event.pointerId) return;
        const distance = event.clientX - spin.startX;
        if (!spin.moved) {
            const lift = zoom.scale > 1 ? event.clientY - spin.startY : 0;
            if (Math.hypot(distance, lift) < DRAG_THRESHOLD) return;
            spin.moved = true;
            lobby.setPointerCapture(event.pointerId);
            lobby.classList.add('lobby-turning');
        }
        const turnPerPixel = SCENE_WIDTH / (stage.clientWidth * zoom.scale) * TURN_PER_UNIT;
        const elapsed = Math.max(1, event.timeStamp - spin.lastTime);
        spin.speed = spin.speed * 0.6 + (event.clientX - spin.lastX) * turnPerPixel / elapsed * 0.4;
        spin.lastX = event.clientX;
        spin.lastTime = event.timeStamp;
        setRotation(spin.startRotation + distance * turnPerPixel);
        // 확대했을 때는 위아래로 끌어 다른 높이를 본다
        if (zoom.scale > 1) setZoom(zoom.scale, zoom.x, spin.startZoomY + (event.clientY - spin.startY) / lobby.clientHeight);
    });

    const endSpin = (event) => {
        if (!spin || spin.pointerId !== event.pointerId) return;
        const {moved, speed, lastTime} = spin;
        spin = null;
        lobby.classList.remove('lobby-turning');
        if (!moved) return;
        ignoreClick = true;
        if (!reducedMotion.matches && event.timeStamp - lastTime < 80) coast(speed);
    };

    window.addEventListener('pointerup', endSpin);
    window.addEventListener('pointercancel', endSpin);

    // 휠을 멈출 때까지는 확대나 페이지 스크롤 중 처음 정한 동작만 한다
    lobby.addEventListener('wheel', (event) => {
        if (event.timeStamp - wheelTime > WHEEL_GAP) {
            const canZoomIn = event.deltaY < 0 && window.scrollY < 1;
            wheelMode = event.ctrlKey || zoom.scale > 1 || canZoomIn ? 'zoom' : 'scroll';
        }
        wheelTime = event.timeStamp;
        if (wheelMode !== 'zoom') return;
        event.preventDefault();
        if (drag || (spin && spin.moved)) return;
        const delta = clamp(event.deltaY * (event.deltaMode === 1 ? 33 : 1), -150, 150);
        const point = getLobbyPoint(event.clientX, event.clientY);
        zoomTo(zoom, zoom.scale * Math.exp(-delta * (event.ctrlKey ? 0.01 : 0.002)), point, point);
    }, {passive: false});

    const readPinch = ([first, second]) => ({
        distance: Math.max(1, Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY)),
        point: getLobbyPoint((first.clientX + second.clientX) / 2, (first.clientY + second.clientY) / 2)
    });

    // 두 번째 손가락이 닿으면 돌리기와 카드 끌기를 멈추고 확대로 바꾼다
    lobby.addEventListener('touchstart', (event) => {
        if (event.touches.length !== 2) return;
        if (event.cancelable) event.preventDefault();
        stopTurn();
        spin = null;
        if (drag) {
            drag = null;
            render();
        }
        ignoreClick = true;
        pinch = {...readPinch(event.touches), zoom};
        lobby.classList.add('lobby-turning');
    }, {passive: false});

    lobby.addEventListener('touchmove', (event) => {
        if (!pinch || event.touches.length !== 2) return;
        if (event.cancelable) event.preventDefault();
        const {distance, point} = readPinch(event.touches);
        zoomTo(pinch.zoom, pinch.zoom.scale * distance / pinch.distance, pinch.point, point);
    }, {passive: false});

    const endPinch = (event) => {
        if (!pinch || event.touches.length === 2) return;
        pinch = null;
        lobby.classList.remove('lobby-turning');
        // 거의 원래 크기면 딱 맞춰 페이지 스크롤을 돌려준다
        if (zoom.scale < 1.05) resetZoom();
    };

    window.addEventListener('touchend', endPinch);
    window.addEventListener('touchcancel', endPinch);

    find('guide').addEventListener('click', (event) => {
        const button = event.target.closest('[data-turn]');
        if (button) turnTo((turnTarget === null ? rotation : turnTarget) + Number(button.dataset.turn));
    });

    stage.addEventListener('click', (event) => {
        if (ignoreClick) {
            ignoreClick = false;
            return;
        }
        if (event.target.closest('[data-guide]')) return;
        const node = event.target.closest('[data-key]');
        if (pending) {
            const isPendingTag = node && node.dataset.key === getKey(pending);
            // 키보드 엔터는 현재 자리에, 누르기는 누른 자리에 단다
            if (isPendingTag && event.detail > 0) return;
            if (!isPendingTag) Object.assign(pending, getPoint(event));
            hangPending();
            return;
        }
        if (node) openDetail(node.dataset.key);
    });

    const keyMoves = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};

    const saveKeyMove = () => {
        clearTimeout(keyTimer);
        if (!keyTarget) return;
        const {wish, x, y} = keyTarget;
        keyTarget = null;
        moveWish(wish, x, y);
    };

    tagLayer.addEventListener('keydown', (event) => {
        const step = keyMoves[event.key];
        const node = event.target.closest('[data-key]');
        if (!step || !node || !canWrite) return;
        const distance = event.shiftKey ? 60 : 20;
        if (pending && getKey(pending) === node.dataset.key) {
            event.preventDefault();
            pending.x = clamp(pending.x + step[0] * distance, 0, SCENE_WIDTH);
            pending.y = clamp(pending.y + step[1] * distance, 0, SCENE_HEIGHT);
            placeNode(node, pending);
            return;
        }
        const wish = findWish(node.dataset.key);
        if (!wish || !isMine(wish)) return;
        event.preventDefault();
        if (keyTarget && keyTarget.wish.id !== wish.id) saveKeyMove();
        const from = keyTarget || projectPoint(wish.angle + rotation, wish.height);
        const next = {wish, x: from.x + step[0] * distance, y: from.y + step[1] * distance};
        if (!isOnTree(next.x, next.y)) return;
        keyTarget = next;
        placeNode(node, next);
        clearTimeout(keyTimer);
        keyTimer = setTimeout(saveKeyMove, 600);
    });

    list.addEventListener('click', (event) => {
        const item = event.target.closest('[data-key]');
        const wish = item && findWish(item.dataset.key);
        if (!wish) return;
        resetZoom();
        // 뒤쪽에 달린 소원도 앞으로 돌려서 보여준다
        turnTo(rotation + normalizeAngle(-wish.angle - rotation));
        openDetail(item.dataset.key);
    });

    find('close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
        openKey = null;
    });
    dialog.addEventListener('click', (event) => {
        if (event.target === dialog) dialog.close();
    });

    find('remove').addEventListener('click', async () => {
        const wish = findWish(openKey);
        dialog.close();
        if (!wish) return;
        if (await changeWishes(wish.uid, (items) => items.filter((item) => item.id !== wish.id))) {
            removedWish = wish;
            showToast('카드를 뗐어요.', true);
            if (wish.image && store.removeImage) {
                const {path} = wish.image;
                setTimeout(() => {
                    if (!getAll().some((item) => item.image && item.image.path === path)) store.removeImage(path).catch(() => {});
                }, 9000);
            }
        }
    });

    undoButton.addEventListener('click', async () => {
        const wish = removedWish;
        removedWish = null;
        toast.hidden = true;
        if (!wish) return;
        if ((wishesByUser.get(wish.uid) || []).length >= MAX_WISHES) {
            showToast('그 사이 카드가 가득 차서 되돌릴 수 없어요.');
            return;
        }
        if (await changeWishes(wish.uid, (items) => [...items, wish])) showToast('카드를 다시 달았어요.');
    });

    // 트리가 도는 장면을 듬성듬성 먼저 받아서, 다 받기 전에도 돌릴 수 있게 한다
    const createTreeDrawer = (canvas) => {
        const context = canvas.getContext('2d');
        const files = new Map();
        const pictures = new Map();
        const opening = new Set();
        const MAX_PICTURES = 20;
        let current = 0;
        let shown = null;
        const getGap = (from, to) => Math.min(Math.abs(from - to), SPIN_COUNT - Math.abs(from - to));
        const getNearest = (indexes) => indexes.reduce((best, index) => best === null || getGap(index, current) < getGap(best, current) ? index : best, null);

        const openPicture = async (index) => {
            if (!files.has(index) || pictures.has(index) || opening.has(index)) return;
            opening.add(index);
            try {
                pictures.set(index, await createImageBitmap(files.get(index)));
                while (pictures.size > MAX_PICTURES) {
                    const farthest = [...pictures.keys()].reduce((far, key) => getGap(key, current) > getGap(far, current) ? key : far);
                    pictures.get(farthest).close();
                    pictures.delete(farthest);
                }
                requestDraw();
            } catch (error) {
                files.delete(index);
            } finally {
                opening.delete(index);
            }
        };

        const loadFiles = async () => {
            for (let part = 1; part <= SPIN_PARTS; part += 1) {
                const response = await fetch(`${SPIN_PATH}-${part}.json`);
                if (!response.ok) return;
                (await response.json()).forEach(({index, image}) => {
                    files.set(index, new Blob([Uint8Array.from(atob(image), (char) => char.charCodeAt(0))], {type: 'image/webp'}));
                });
                requestDraw();
            }
        };
        // 끊기면 받은 장면까지만 쓴다
        loadFiles().catch(() => {});

        return (index) => {
            current = index;
            const wanted = getNearest([...files.keys()]);
            if (wanted === null) return;
            openPicture(wanted);
            [1, -1, 2, -2, 3, -3].forEach((step) => openPicture((index + step + SPIN_COUNT) % SPIN_COUNT));
            const ready = getNearest([...pictures.keys()]);
            if (ready === null || ready === shown) return;
            context.drawImage(pictures.get(ready), 0, 0, canvas.width, canvas.height);
            shown = ready;
        };
    };

    // 이미지 저장: 화면 크기와 상관없이 같은 그림을 그린다
    const loadImage = async (path) => {
        const response = await fetch(path);
        if (!response.ok) throw new Error('이미지를 불러오지 못했습니다.');
        return createImageBitmap(await response.blob(), {premultiplyAlpha: 'premultiply'});
    };

    const splitLines = (context, text, width, maxLines) => {
        const lines = [''];
        for (const char of text.replace(/\s+/g, ' ')) {
            const last = lines.length - 1;
            if (context.measureText(lines[last] + char).width <= width) {
                lines[last] += char;
            } else if (lines.length < maxLines) {
                lines.push(char.trim());
            } else {
                while (context.measureText(`${lines[last]}…`).width > width) lines[last] = lines[last].slice(0, -1);
                lines[last] += '…';
                break;
            }
        }
        return lines;
    };

    const drawTag = (context, wish, offsetX, paper) => {
        const point = projectPoint(wish.angle + rotation, wish.height);
        if (point.depth < HIDE_DEPTH) return;
        const width = 146;
        const height = width * paper.height / paper.width;
        context.save();
        context.globalAlpha = clamp((point.depth - HIDE_DEPTH) / 0.2, 0, 1);
        context.translate(offsetX + point.x, point.y);
        context.rotate(toRadian(getAngle(wish)));
        context.scale(getTagWidth(point.depth), 1);
        context.drawImage(paper, -width / 2, 0, width, height);
        context.fillStyle = '#3a1216';
        context.font = '700 10.5px "Gowun Batang", Pretendard, serif';
        splitLines(context, wish.text, 106, 5).forEach((line, index) => context.fillText(line, 0, height * 0.5 + index * 13));
        context.font = '700 7.5px "Gowun Batang", Pretendard, serif';
        context.fillText(getName(wish), 0, height * 0.885);
        context.restore();
    };

    // 화면의 마스크처럼 장면 양옆을 로비 사진에 스며들게 한다
    const softenSides = (image) => {
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d');
        const fade = context.createLinearGradient(0, 0, image.width, 0);
        [[0, 0], [0.02, 1], [0.98, 1], [1, 0]].forEach(([stop, alpha]) => fade.addColorStop(stop, `rgba(0, 0, 0, ${alpha})`));
        context.drawImage(image, 0, 0);
        context.globalCompositeOperation = 'destination-in';
        context.fillStyle = fade;
        context.fillRect(0, 0, image.width, image.height);
        return canvas;
    };

    const createImage = async () => {
        const width = 1350;
        const cropLeft = STAGE_LEFT + TREE_CENTER - width / 2;
        const wishes = getAll().sort((a, b) => a.at - b.at);
        const letters = `소원 트리익명${wishes.map((wish) => wish.text + wish.name).join('')}`;
        const tree = find('canvas');
        const [photo, paper] = await Promise.all([...['lobby-tree', 'wish-tag'].map((name) => loadImage(`resource/images/${name}.webp`)), document.fonts.load('700 24px "Gowun Batang"', letters).catch(() => [])]);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = SCENE_HEIGHT + 150;
        const context = canvas.getContext('2d');
        // 보이는 방향 그대로 담는다
        const stageLeft = STAGE_LEFT - cropLeft;
        context.drawImage(photo, -cropLeft, 0, LOBBY_WIDTH, SCENE_HEIGHT);
        context.drawImage(softenSides(tree), stageLeft + SPIN_FRAME.x, SPIN_FRAME.y, SPIN_FRAME.width, SPIN_FRAME.height);
        context.fillStyle = '#3f0d16';
        context.fillRect(0, SCENE_HEIGHT, width, 150);
        context.textAlign = 'center';
        context.fillStyle = '#fffaf0';
        context.font = '700 64px "Gowun Batang", Pretendard, serif';
        context.fillText('소원 트리', width / 2, SCENE_HEIGHT + 97);
        wishes.forEach((wish) => drawTag(context, wish, stageLeft, paper));
        return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('이미지를 만들지 못했습니다.')), 'image/jpeg', 0.92));
    };

    saveButton.addEventListener('click', async () => {
        saveButton.disabled = true;
        try {
            await downloads.save({filename: '소원-트리.jpg', data: await createImage()});
            showToast('이미지를 저장했어요.');
        } catch (error) {
            if (!error || error.code !== 'declined') showToast('이미지를 저장하지 못했어요. 다른 브라우저에서 다시 해 주세요.');
        } finally {
            saveButton.disabled = false;
        }
    });

    // 배경 음악: 브라우저가 자동 재생을 막으므로 버튼을 눌렀을 때만 튼다
    const MUSIC_VOLUME = 0.35;
    const musicButton = find('music');
    const audio = find('audio');
    let fadeFrame = 0;

    const setMusicButton = (isOn) => {
        musicButton.setAttribute('aria-pressed', String(isOn));
        find('music-text').textContent = isOn ? '음악 끄기' : '음악 켜기';
        find('music-icon').src = `resource/images/icons/icon-sound-${isOn ? 'on' : 'off'}.svg`;
    };

    // 음량을 서서히 바꾼다
    const fadeMusic = (target, onEnd) => {
        cancelAnimationFrame(fadeFrame);
        if (reducedMotion.matches) {
            audio.volume = target;
            if (onEnd) onEnd();
            return;
        }
        const from = audio.volume;
        const startTime = performance.now();
        const step = (time) => {
            const progress = clamp((time - startTime) / 1200, 0, 1);
            audio.volume = from + (target - from) * progress;
            if (progress < 1) fadeFrame = requestAnimationFrame(step);
            else if (onEnd) onEnd();
        };
        fadeFrame = requestAnimationFrame(step);
    };

    musicButton.addEventListener('click', async () => {
        if (musicButton.getAttribute('aria-pressed') === 'true') {
            setMusicButton(false);
            fadeMusic(0, () => audio.pause());
            return;
        }
        setMusicButton(true);
        try {
            if (audio.paused) audio.volume = 0;
            await audio.play();
            fadeMusic(MUSIC_VOLUME);
        } catch (error) {
            setMusicButton(false);
            showToast('음악을 틀지 못했어요. 잠시 뒤 다시 눌러 주세요.');
        }
    });

    // 내 컴퓨터에서 열었을 때 쓰는 저장소 (이 브라우저에만 저장)
    const createLocalStore = () => {
        const storageKey = 'wish-tree';
        return {
            uid: 'me',
            subscribe: (onData) => {
                let data = null;
                try {
                    data = JSON.parse(localStorage.getItem(storageKey));
                } catch (error) {
                    data = null;
                }
                onData([['me', data]], true);
            },
            save: async (uid, items) => localStorage.setItem(storageKey, JSON.stringify({items}))
        };
    };

    // 모두가 함께 쓰는 저장소 (Supabase). 방문자마다 익명 계정을 하나씩 만들어 자기 줄만 고치게 한다
    const createSupabaseStore = async () => {
        const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
        let uid = null;
        try {
            const {data: {session}} = await client.auth.getSession();
            if (session) {
                uid = session.user.id;
            } else {
                const {data, error} = await client.auth.signInAnonymously();
                if (error) throw error;
                uid = data.user.id;
            }
        } catch (error) {
            uid = null;
        }
        return {
            uid,
            subscribe: (onData, onError) => {
                let reloadTimer = 0;
                const load = async () => {
                    const {data, error} = await client.from('wishes').select('owner, items');
                    if (error) {
                        onError(error);
                        return;
                    }
                    onData(data.map((row) => [row.owner, {items: row.items}]), true);
                };
                // 누군가 소원을 바꾸면 잠깐 모았다가 한 번만 다시 불러온다
                client.channel('wishes-live').on('postgres_changes', {event: '*', schema: 'public', table: 'wishes'}, () => {
                    clearTimeout(reloadTimer);
                    reloadTimer = setTimeout(load, 300);
                }).subscribe();
                load();
            },
            save: async (owner, items) => {
                const {error} = await client.from('wishes').upsert({owner, items, updated_at: new Date().toISOString()});
                if (error) throw error;
            },
            uploadImage: async (owner, id, {blob, type}) => {
                const path = `${owner}/${id}.${type === 'image/webp' ? 'webp' : 'jpg'}`;
                const {error} = await client.storage.from(IMAGE_BUCKET).upload(path, blob, {contentType: type, cacheControl: '31536000', upsert: true});
                if (error) throw error;
                return path;
            },
            getImageUrl: (path) => client.storage.from(IMAGE_BUCKET).getPublicUrl(path).data.publicUrl,
            removeImage: async (path) => {
                const {error} = await client.storage.from(IMAGE_BUCKET).remove([path]);
                if (error) throw error;
            },
            // 카드에 쓰이지 않는 내 이미지(올리다 만 것, 뗀 카드의 것)를 정리한다
            cleanImages: async (keep) => {
                const {data, error} = await client.storage.from(IMAGE_BUCKET).list(uid, {limit: 100});
                if (error || !data) return;
                const extra = data.map((file) => `${uid}/${file.name}`).filter((path) => !keep.has(path));
                if (extra.length) await client.storage.from(IMAGE_BUCKET).remove(extra);
            }
        };
    };

    // 브라우저 기본 다운로드로 이미지를 저장한다
    const fileDownloads = {
        save: async ({filename, data}) => {
            const link = document.createElement('a');
            link.href = URL.createObjectURL(data);
            link.download = filename;
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        }
    };

    const start = async () => {
        let readyMessage = '';
        downloads = fileDownloads;
        if (window.supabase) {
            store = await createSupabaseStore();
            canWrite = Boolean(store.uid);
            readyMessage = canWrite ? '' : '지금은 소원을 볼 수만 있어요. 잠시 뒤 페이지를 다시 열어 주세요.';
        } else if (IS_LOCAL) {
            store = createLocalStore();
            canWrite = true;
            readyMessage = '미리보기예요. 소원은 이 브라우저에만 저장돼요.';
        } else {
            setState('트리와 연결하지 못했어요. 페이지를 다시 열어 주세요.');
            return;
        }
        saveButton.hidden = !downloads;
        imageField.hidden = !(canWrite && store.uploadImage);
        const slowTimer = setTimeout(() => setState('연결이 늦어지고 있어요. 계속 불러오는 중이에요.'), 10000);
        store.subscribe((entries, isConfirmed) => {
            wishesByUser.clear();
            entries.forEach(([uid, data]) => wishesByUser.set(uid, readWishes(uid, data)));
            if (isConfirmed && !isReady) {
                isReady = true;
                clearTimeout(slowTimer);
                setState(readyMessage);
                if (canWrite && store.cleanImages) {
                    const keep = new Set((wishesByUser.get(store.uid) || []).filter((wish) => wish.image).map((wish) => wish.image.path));
                    store.cleanImages(keep).catch(() => {});
                }
            }
            render();
        }, () => {
            clearTimeout(slowTimer);
            isReady = false;
            canWrite = false;
            setState('트리와 연결이 끊겼어요. 페이지를 다시 열어 주세요.');
            render();
        });
    };

    drawTree = createTreeDrawer(find('canvas'));
    updateForm();
    start().catch(() => setState('트리를 불러오지 못했어요. 페이지를 다시 열어 주세요.'));
});
