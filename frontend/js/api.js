/**
 * API Client — HTTP wrapper for backend communication.
 * All requests go through this module for consistent error handling.
 */

const API = {
    BASE_URL: '/api',

    /**
     * Make an HTTP request to the backend.
     */
    async request(endpoint, options = {}) {
        const url = `${this.BASE_URL}${endpoint}`;
        const config = {
            headers: { 'Content-Type': 'application/json' },
            ...options,
        };

        if (config.body && typeof config.body === 'object' && !(config.body instanceof FormData)) {
            config.body = JSON.stringify(config.body);
        }

        // FormData — let browser set Content-Type with boundary
        if (config.body instanceof FormData) {
            delete config.headers['Content-Type'];
        }

        try {
            const response = await fetch(url, config);
            const data = await response.json();

            if (!response.ok || !data.success) {
                throw new Error(data.error || `HTTP ${response.status}`);
            }

            return data.data;
        } catch (err) {
            console.error(`API Error [${options.method || 'GET'} ${endpoint}]:`, err);
            throw err;
        }
    },

    // ── Convenience Methods ─────────────────────────
    get(endpoint) { return this.request(endpoint); },
    post(endpoint, body) { return this.request(endpoint, { method: 'POST', body }); },
    put(endpoint, body) { return this.request(endpoint, { method: 'PUT', body }); },
    del(endpoint) { return this.request(endpoint, { method: 'DELETE' }); },

    upload(endpoint, formData) {
        return this.request(endpoint, { method: 'POST', body: formData });
    },

    // ── Domain-Specific Calls ───────────────────────

    // Auth
    login(data) { return this.post('/auth/login', data); },
    quickLogin(data) { return this.post('/auth/quick-login', data); },
    logout() { return this.post('/auth/logout'); },
    getMe() { return this.get('/auth/me'); },
    verifyConnection(data) { return this.post('/auth/verify', data || {}); },
    getAccounts() { return this.get('/auth/accounts'); },
    getSavedAccounts() { return this.get('/auth/saved-accounts'); },

    // Health
    health() { return this.get('/health'); },

    // Dashboard
    dashboardSummary() { return this.get('/dashboard/summary'); },

    // Batches
    listBatches(status) { return this.get(`/batches${status ? `?status=${status}` : ''}`); },
    getBatch(id) { return this.get(`/batches/${id}`); },
    createBatch(data) { return this.post('/batches', data); },
    updateBatch(id, data) { return this.put(`/batches/${id}`, data); },
    deleteBatch(id) { return this.del(`/batches/${id}`); },
    getBatchSummary(id) { return this.get(`/batches/${id}/summary`); },
    uploadExcel(formData) { return this.upload('/batches/upload', formData); },
    generatePdfs(id) { return this.post(`/batches/${id}/generate-pdfs`); },
    downloadTemplate() { window.open('/api/batches/template', '_blank'); },
    sendEmails(id, data) { return this.post(`/batches/${id}/send-emails`, data || {}); },
    sendProgress(id) { return this.get(`/batches/${id}/send-progress`); },
    cancelSend(id) { return this.post(`/batches/${id}/cancel-send`); },
    previewEmail(id, partyId) { return this.post(`/batches/${id}/preview-email`, { party_id: partyId }); },
    getMergeFields() { return this.get('/batches/merge-fields'); },

    // Parties
    listParties(batchId, status) {
        let url = `/parties/batch/${batchId}`;
        if (status) url += `?status=${status}`;
        return this.get(url);
    },
    listAllParties() { return this.get('/parties/all'); },
    getParty(id) { return this.get(`/parties/${id}`); },
    createParty(data) { return this.post('/parties', data); },
    updateParty(id, data) { return this.put(`/parties/${id}`, data); },
    deleteParty(id) { return this.del(`/parties/${id}`); },
    bulkUpdateParties(data) { return this.post('/parties/bulk-update', data); },

    // Settings
    getSettings() { return this.get('/settings'); },
    updateSettings(data) { return this.put('/settings', data); },
    testConnection(data) { return this.post('/settings/test-connection', data); },
    clearData(mode) { return this.post('/settings/clear-data', { confirm: true, mode: mode || 'all' }); },

    // Listener
    listenerStatus() { return this.get('/listener/status'); },
    startListener() { return this.post('/listener/start'); },
    stopListener() { return this.post('/listener/stop'); },
    pollNow() { return this.post('/listener/poll'); },
    checkReminders() { return this.post('/listener/check-reminders'); },
    sendReminder(partyId) { return this.post(`/listener/send-reminder/${partyId}`); },
    getActivity(limit, category, batchId) {
        let url = `/listener/activity?limit=${limit || 50}`;
        if (category) url += `&category=${category}`;
        if (batchId) url += `&batch_id=${batchId}`;
        return this.get(url);
    },

    // Evidence
    browseEvidence(path) { return this.get(`/evidence/browse?path=${encodeURIComponent(path || '')}`); },
    evidenceStats() { return this.get('/evidence/stats'); },
    batchAttachments(id) { return this.get(`/evidence/batch/${id}`); },

    // Templates
    listTemplates(category) { return this.get(`/templates${category ? `?category=${category}` : ''}`); },
    getTemplate(id) { return this.get(`/templates/${id}`); },
    createTemplate(data) { return this.post('/templates', data); },
    updateTemplate(id, data) { return this.put(`/templates/${id}`, data); },
    deleteTemplate(id) { return this.del(`/templates/${id}`); },
    resetTemplate(id) { return this.post(`/templates/${id}/reset`); },

    // Merge Fields
    listMergeFields() { return this.get('/merge-fields'); },
    createMergeField(data) { return this.post('/merge-fields', data); },
    updateMergeField(id, data) { return this.put(`/merge-fields/${id}`, data); },
    deleteMergeField(id) { return this.del(`/merge-fields/${id}`); },
};
