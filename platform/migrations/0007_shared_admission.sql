create unlogged table login_attempts(key text primary key, window_start timestamptz not null, count integer not null);
create unlogged table inference_leases(id uuid primary key, person integer not null, replica text not null, expires_at timestamptz not null);
create index inference_leases_expiry on inference_leases(expires_at);
