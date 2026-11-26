/**
 * Vendor Master Page — Consolidated view of all parties across all batches
 * with search, status filter, batch links, and reminder info.
 */

const VendorsPage = {
    _allParties: [],
    _statusFilter: '',

    async render() {
        const content = document.getElementById('page-content');
        content.innerHTML = Components.loadingState();

        try {
            const parties = await API.listAllParties();
            this._allParties = parties;

            // Calculate summary stats
            const confirmed = parties.filter(p => p.status === 'confirmed').length;
            const disputed = parties.filter(p => p.status === 'disputed').length;
            const pending = parties.filter(p => ['sent', 'pending', 'reminder_sent', 'not_sent'].includes(p.status)).length;
            const uniqueEmails = new Set(parties.map(p => (p.email || '').toLowerCase()).filter(e => e)).size;

            content.innerHTML = `
                <div class="animate-fadeIn">
                    <div class="page-subheader">
                        <p class="page-subheader-desc">All parties across all batches</p>
                        <div class="page-subheader-actions">
                            <button class="btn btn-secondary btn-sm" onclick="VendorsPage.exportVendors()" title="Export as CSV">
                                <i data-lucide="download"></i> Export CSV
                            </button>
                        </div>
                    </div>
                    <div class="cards-grid" style="grid-template-columns: repeat(4, 1fr); margin-bottom: 20px;">
                        ${Components.summaryCard('Total Vendors', parties.length, 'users', 'total', `${uniqueEmails} unique emails`)}
                        ${Components.summaryCard('Confirmed', confirmed, 'check-circle', 'confirmed')}
                        ${Components.summaryCard('Disputed', disputed, 'alert-circle', 'disputed')}
                        ${Components.summaryCard('Pending', pending, 'clock', 'pending')}
                    </div>

                    <div class="table-container">
                        <div class="table-toolbar">
                            <div class="table-toolbar-left">
                                <div class="table-search">
                                    <i data-lucide="search" class="search-icon"></i>
                                    <input type="text" placeholder="Search vendors..." id="vendor-search"
                                           oninput="VendorsPage.applyFilters()">
                                </div>
                                <div class="filter-chips" style="display:flex;gap:6px;margin-left:12px;">
                                    <button class="chip chip-active" data-status="" onclick="VendorsPage.setStatus('')">All</button>
                                    <button class="chip" data-status="confirmed" onclick="VendorsPage.setStatus('confirmed')">Confirmed</button>
                                    <button class="chip" data-status="disputed" onclick="VendorsPage.setStatus('disputed')">Disputed</button>
                                    <button class="chip" data-status="sent" onclick="VendorsPage.setStatus('sent')">Sent</button>
                                    <button class="chip" data-status="not_sent" onclick="VendorsPage.setStatus('not_sent')">Not Sent</button>
                                </div>
                            </div>
                            <div class="table-toolbar-right">
                                <span class="text-sm text-muted" id="vendor-count">${parties.length} vendors</span>
                            </div>
                        </div>
                        <div class="data-table-wrapper" style="max-height: calc(100vh - 360px); overflow-y: auto;">
                            <table class="data-table">
                                <thead>
                                    <tr>
                                        <th>Party Name</th>
                                        <th>Email</th>
                                        <th class="cell-amount">Balance</th>
                                        <th>Client / Batch</th>
                                        <th>Reminders</th>
                                        <th>Status</th>
                                        <th style="width:50px"></th>
                                    </tr>
                                </thead>
                                <tbody id="vendors-tbody">
                                    ${this._renderRows(parties)}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            `;

            lucide.createIcons();
        } catch (err) {
            content.innerHTML = Components.emptyState('alert-circle', 'Error', err.message);
            lucide.createIcons();
        }
    },

    _renderRows(parties) {
        if (!parties.length) {
            return '<tr><td colspan="7" class="text-center text-muted" style="padding:32px">No vendors found.</td></tr>';
        }
        return parties.map(p => `
            <tr>
                <td class="cell-name">${p.party_name}</td>
                <td class="text-sm">${p.email || '—'}</td>
                <td class="cell-amount">${Components.formatCurrency(p.balance_amount)}</td>
                <td>
                    <a href="#/batches/${p.batch_id}" class="text-sm" style="color:var(--color-primary-500);text-decoration:none;" title="Go to batch">
                        ${p.client_name || '—'}
                    </a>
                    <div class="text-xs text-muted">${p.batch_id || ''} • FY ${p.financial_year || '—'}</div>
                </td>
                <td class="text-sm text-center">
                    ${(p.reminder_count || 0) > 0
                ? `<span class="reminder-badge">${p.reminder_count}</span>`
                : '<span class="text-muted">—</span>'}
                </td>
                <td>${Components.statusTag(p.status)}</td>
                <td>
                    <button class="btn-icon" title="Go to batch" onclick="App.navigate('/batches/${p.batch_id}')">
                        <i data-lucide="external-link" style="width:14px;height:14px"></i>
                    </button>
                </td>
            </tr>
        `).join('');
    },

    setStatus(status) {
        this._statusFilter = status;
        document.querySelectorAll('.filter-chips .chip').forEach(c => {
            c.classList.toggle('chip-active', c.dataset.status === status);
        });
        this.applyFilters();
    },

    applyFilters() {
        const q = (document.getElementById('vendor-search')?.value || '').toLowerCase();
        const status = this._statusFilter;

        const filtered = this._allParties.filter(p => {
            const matchesSearch = !q ||
                p.party_name.toLowerCase().includes(q) ||
                (p.email || '').toLowerCase().includes(q) ||
                (p.client_name || '').toLowerCase().includes(q) ||
                (p.batch_id || '').toLowerCase().includes(q);

            const matchesStatus = !status || p.status === status;

            return matchesSearch && matchesStatus;
        });

        document.getElementById('vendors-tbody').innerHTML = this._renderRows(filtered);
        document.getElementById('vendor-count').textContent = `${filtered.length} vendors`;
        lucide.createIcons();
    },

    exportVendors() {
        const parties = this._allParties;
        if (!parties.length) {
            Toast.warning('No Data', 'No vendors to export.');
            return;
        }

        const headers = ['Party Name', 'Email', 'Balance', 'Client', 'Batch ID', 'FY', 'Status', 'Reminders'];
        const rows = parties.map(p => [
            p.party_name,
            p.email || '',
            p.balance_amount || 0,
            p.client_name || '',
            p.batch_id || '',
            p.financial_year || '',
            p.status || '',
            p.reminder_count || 0,
        ]);

        let csv = headers.join(',') + '\n';
        rows.forEach(r => {
            csv += r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',') + '\n';
        });

        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `vendor_master_${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        URL.revokeObjectURL(url);
        Toast.success('Exported', `${parties.length} vendors exported as CSV.`);
    },
};
