// Only one row can expose its action at a time.
let exposed;
function closeAction() {
    exposed?.removeAttribute('data-open');
    exposed = undefined;
}

document.addEventListener('pointerdown', event => {
    if (exposed && !exposed.contains(event.target)) closeAction();
}, true);
document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && exposed) {
        const opener = exposed.firstElementChild;
        closeAction();
        opener.focus({ preventScroll: true });
    }
});

export function enableSwipeDelete(row, opener, remove) {
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'swipe-delete icon trash-icon';
    action.textContent = 'Delete';
    action.onclick = () => {
        closeAction();
        remove();
    };
    row.append(action);
    row.classList.add('swipe-row');
    opener.setAttribute('aria-description', 'Swipe left to delete or open the photo for more actions.');
    let gesture;
    let preventTap = false;

    function fullSwipe(dx, dy) {
        return dx >= gesture.width * .6 && dx > Math.abs(dy) * 1.25;
    }

    function settle(open) {
        closeAction();
        if (open) {
            exposed = row;
            row.setAttribute('data-open', '');
        }
        gesture = undefined;
        row.removeAttribute('data-dragging');
        row.removeAttribute('data-armed');
        row.style.removeProperty('--reveal');
        action.textContent = 'Delete';
    }

    opener.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.button !== 0) return;
        preventTap = false;
        gesture = {
            id: event.pointerId, x: event.clientX, y: event.clientY,
            start: exposed === row ? action.offsetWidth : 0,
            width: row.clientWidth
        };
    });
    opener.addEventListener('pointermove', event => {
        if (gesture?.id !== event.pointerId) return;
        const dx = gesture.x - event.clientX;
        const dy = Math.abs(gesture.y - event.clientY);
        if (!gesture.dragging) {
            if (Math.max(Math.abs(dx), dy) < 8) return;
            preventTap = true;
            // Let vertical or diagonal gestures scroll the review normally.
            if (Math.abs(dx) <= dy * 1.25) return settle(false);
            gesture.dragging = true;
            opener.setPointerCapture(event.pointerId);
            row.setAttribute('data-dragging', '');
        }
        const distance = Math.max(0, Math.min(gesture.width, gesture.start + dx));
        row.style.setProperty('--reveal', distance + 'px');
        const armed = fullSwipe(dx, dy);
        if (armed !== row.hasAttribute('data-armed')) {
            row.toggleAttribute('data-armed', armed);
            action.textContent = armed ? 'Release to delete' : 'Delete';
        }
    });
    // Stop a horizontal fling from swallowing the next tap on Delete or Undo.
    opener.addEventListener('touchmove', event => {
        if (gesture?.dragging && event.cancelable) event.preventDefault();
    }, { passive: false });
    opener.addEventListener('pointerup', event => {
        if (gesture?.id !== event.pointerId) return;
        if (!gesture.dragging) {
            gesture = undefined;
            return;
        }
        const dx = gesture.x - event.clientX;
        const shouldDelete = fullSwipe(dx, gesture.y - event.clientY);
        settle(!shouldDelete && gesture.start + dx >= 40);
        if (shouldDelete) remove();
    });
    for (const type of ['pointercancel', 'lostpointercapture']) {
        opener.addEventListener(type, event => {
            // A touch initially belongs to the thumbnail or caption. Its
            // capture loss bubbles when the button takes over the drag.
            if (type === 'lostpointercapture' && event.target !== opener) return;
            if (gesture?.id === event.pointerId) settle(false);
        });
    }
    opener.addEventListener('click', event => {
        // Some mobile browsers send a click when a horizontal drag ends.
        if ((preventTap && event.detail) || exposed === row) {
            event.preventDefault();
            event.stopImmediatePropagation();
            closeAction();
        }
    }, true);
}
