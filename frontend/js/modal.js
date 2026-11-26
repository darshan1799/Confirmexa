/**
 * Modal dialog system.
 */

const Modal = {
    overlay: null,
    modal: null,
    titleEl: null,
    bodyEl: null,
    footerEl: null,

    init() {
        this.overlay = document.getElementById('modal-overlay');
        this.modal = document.getElementById('modal');
        this.titleEl = document.getElementById('modal-title');
        this.bodyEl = document.getElementById('modal-body');
        this.footerEl = document.getElementById('modal-footer');

        // Close on overlay click
        this.overlay.addEventListener('click', (e) => {
            if (e.target === this.overlay) this.close();
        });

        // Close on X button
        document.getElementById('modal-close').addEventListener('click', () => this.close());

        // Close on Escape
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && this.isOpen()) this.close();
        });
    },

    open({ title, body, footer, size, onClose }) {
        if (!this.overlay) this.init();

        this.titleEl.textContent = title || 'Dialog';
        this.bodyEl.innerHTML = typeof body === 'string' ? body : '';
        this.footerEl.innerHTML = typeof footer === 'string' ? footer : '';

        if (typeof body !== 'string' && body instanceof HTMLElement) {
            this.bodyEl.innerHTML = '';
            this.bodyEl.appendChild(body);
        }

        // Size
        this.modal.classList.remove('modal-lg', 'modal-xl');
        if (size === 'lg') this.modal.classList.add('modal-lg');
        if (size === 'xl') this.modal.classList.add('modal-xl');

        this._onClose = onClose || null;
        this.overlay.classList.add('visible');
        document.body.style.overflow = 'hidden';

        // Initialize any Lucide icons in the modal
        lucide.createIcons({ nodes: [this.modal] });
    },

    close() {
        if (!this.overlay) return;
        this.overlay.classList.remove('visible');
        document.body.style.overflow = '';
        if (this._onClose) this._onClose();
    },

    isOpen() {
        return this.overlay && this.overlay.classList.contains('visible');
    },

    confirm({ title, message, icon, iconType, confirmText, confirmClass, onConfirm }) {
        const iconHtml = icon
            ? `<div class="confirm-icon icon-${iconType || 'warning'}"><i data-lucide="${icon}"></i></div>`
            : '';

        this.open({
            title: title || 'Confirm',
            body: `${iconHtml}<p class="confirm-message">${message}</p>`,
            footer: `
                <button class="btn btn-secondary" onclick="Modal.close()">Cancel</button>
                <button class="btn ${confirmClass || 'btn-primary'}" id="modal-confirm-btn">
                    ${confirmText || 'Confirm'}
                </button>
            `,
            size: null,
        });

        // Bind confirm action
        setTimeout(() => {
            const btn = document.getElementById('modal-confirm-btn');
            if (btn) {
                btn.addEventListener('click', () => {
                    this.close();
                    if (onConfirm) onConfirm();
                });
            }
        }, 50);
    },
};
