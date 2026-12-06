/* ---------- Tickets support ---------- */

// Libellés lisibles des statuts de ticket.
const TICKET_STATUS_LABELS = {
    'nouveau': 'Nouveau',
    'en_cours': 'En cours',
    'résolu': 'Résolu'
};

// Charge et affiche la liste des tickets (permission 'support').
async function loadTickets() {
    const tbody = document.getElementById('tickets-tbody');
    try {
        const response = await apiFetch('/api/support/tickets');
        const tickets = await response.json();

        tbody.innerHTML = '';

        if (!Array.isArray(tickets) || tickets.length === 0) {
            const row = document.createElement('tr');
            row.innerHTML = '<td colspan="6" style="text-align: center;">Aucun ticket pour le moment</td>';
            tbody.appendChild(row);
            return;
        }

        // Les tickets les plus récents d'abord.
        tickets.slice().sort((a, b) => b.id - a.id).forEach(ticket => {
            const row = document.createElement('tr');
            const date = new Date(ticket.createdAt);
            const formattedDate = date.toLocaleDateString('fr-FR', {
                day: '2-digit', month: '2-digit', year: 'numeric',
                hour: '2-digit', minute: '2-digit'
            });
            const statusLabel = TICKET_STATUS_LABELS[ticket.status] || ticket.status;
            row.innerHTML = `
                <td>#${ticket.id}</td>
                <td>${formattedDate}</td>
                <td>${escapeHtml(ticket.name)}<br><small>${escapeHtml(ticket.email)}</small></td>
                <td>${escapeHtml(ticket.subject)}</td>
                <td><span class="ticket-status ticket-status-${escapeHtml(ticket.status)}">${escapeHtml(statusLabel)}</span></td>
                <td class="admin-actions">
                    <button type="button" class="btn btn-ghost btn-small" data-action="open">Ouvrir</button>
                </td>
            `;
            row.querySelector('[data-action="open"]').addEventListener('click', () => openTicket(ticket));
            tbody.appendChild(row);
        });
    } catch (error) {
        console.error('Erreur lors du chargement des tickets:', error);
        tbody.innerHTML = '<tr><td colspan="6" style="text-align: center;">Erreur de chargement</td></tr>';
    }
}

// Ouvre le panneau de détail et le pré-remplit avec le ticket choisi.
function openTicket(ticket) {
    openTicketId = ticket.id;
    document.getElementById('ticket-detail').hidden = false;
    document.getElementById('ticket-detail-title').textContent =
        `Ticket #${ticket.id} — ${ticket.subject}`;
    document.getElementById('ticket-detail-meta').textContent =
        `${ticket.name} <${ticket.email}> — créé le ${new Date(ticket.createdAt).toLocaleString('fr-FR')}`;
    document.getElementById('ticket-detail-message').textContent = ticket.message;
    document.getElementById('ticket-status').value = ticket.status;
    document.getElementById('ticket-reply').value = ticket.reply || '';
    document.getElementById('ticket-note').value = ticket.internalNote || '';
    const error = document.getElementById('ticket-detail-error');
    error.hidden = true;
    error.textContent = '';
    document.getElementById('ticket-detail').scrollIntoView({ behavior: 'smooth' });
}

// Enregistre le statut, la réponse et la note interne (PUT /api/support/tickets/:id).
async function saveTicket() {
    if (openTicketId === null) return;
    const error = document.getElementById('ticket-detail-error');
    error.hidden = true;

    try {
        const response = await apiFetch(`/api/support/tickets/${openTicketId}`, {
            method: 'PUT',
            body: JSON.stringify({
                status: document.getElementById('ticket-status').value,
                reply: document.getElementById('ticket-reply').value,
                internalNote: document.getElementById('ticket-note').value
            })
        });

        if (response.ok) {
            alert('Ticket mis à jour.');
            openTicketId = null;
            document.getElementById('ticket-detail').hidden = true;
            loadTickets();
        } else {
            const result = await response.json().catch(() => ({}));
            error.textContent = result.error || 'Erreur lors de la mise à jour.';
            error.hidden = false;
        }
    } catch (e) {
        console.error('Erreur lors de la mise à jour du ticket:', e);
        error.textContent = 'Erreur réseau lors de la mise à jour.';
        error.hidden = false;
    }
}