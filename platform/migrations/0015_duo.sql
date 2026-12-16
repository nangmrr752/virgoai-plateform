-- Duo Universal Prompt state for a pending sign-in ticket.
alter table mfa_tickets add column duo_state text unique, add column duo_nonce text;
