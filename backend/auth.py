"""Username/password accounts with salted PBKDF2 hashes and bearer tokens."""
import hashlib
import hmac
import secrets

from fastapi import Header, HTTPException

from . import db


def hash_password(password: str, salt: str | None = None) -> tuple[str, str]:
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 200_000)
    return digest.hex(), salt


def verify_password(password: str, pw_hash: str, salt: str) -> bool:
    candidate, _ = hash_password(password, salt)
    return hmac.compare_digest(candidate, pw_hash)


def issue_token(user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    with db.connect() as conn:
        conn.execute("INSERT INTO tokens (token, user_id, created_at) VALUES (?, ?, ?)",
                     (token, user_id, db.now()))
    return token


def revoke_token(token: str) -> None:
    with db.connect() as conn:
        conn.execute("DELETE FROM tokens WHERE token = ?", (token,))


def current_user(authorization: str = Header(default="")) -> dict:
    """FastAPI dependency: resolves the bearer token to a user row."""
    token = authorization.removeprefix("Bearer ").strip()
    if not token:
        raise HTTPException(401, "Not signed in")
    with db.connect() as conn:
        row = conn.execute(
            "SELECT u.* FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.token = ?", (token,)
        ).fetchone()
    if row is None:
        raise HTTPException(401, "Session expired, please sign in again")
    user = dict(row)
    user["token"] = token
    return user
