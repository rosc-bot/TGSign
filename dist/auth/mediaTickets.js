"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.issueMediaTicket = issueMediaTicket;
exports.isValidMediaTicket = isValidMediaTicket;
exports.resetMediaTickets = resetMediaTickets;
const crypto_1 = require("crypto");
const TTL_MS = 15 * 60000;
/** Bounds the map on a long messenger session; oldest go first. */
const MAX_TICKETS = 100;
const tickets = new Map();
function sweep() {
    const now = Date.now();
    for (const [id, ticket] of tickets)
        if (ticket.expiresAt <= now)
            tickets.delete(id);
    while (tickets.size >= MAX_TICKETS) {
        const oldest = tickets.keys().next();
        if (oldest.done)
            break;
        tickets.delete(oldest.value);
    }
}
function issueMediaTicket(scope) {
    if (scope == null || String(scope).trim() === '')
        throw new Error('媒体票据必须绑定有效的 scope');
    sweep();
    const ticket = (0, crypto_1.randomBytes)(24).toString('base64url');
    const expiresAt = Date.now() + TTL_MS;
    // Bind the ticket to the one account it was minted for: a ticket that leaks
    // out of an <img> URL must not open another account's media.
    tickets.set(ticket, { expiresAt, scope: String(scope).trim() });
    return { ticket, expiresAt };
}
/** Unlike the captcha, this is not consumed: one page renders many images from one ticket. */
function isValidMediaTicket(ticket, scope) {
    if (!ticket)
        return false;
    const found = tickets.get(ticket);
    if (!found)
        return false;
    if (found.expiresAt <= Date.now()) {
        tickets.delete(ticket);
        return false;
    }
    if (found.scope !== undefined && String(scope ?? '') !== found.scope)
        return false;
    return true;
}
/** Test hook: drops every outstanding ticket. */
function resetMediaTickets() {
    tickets.clear();
}
