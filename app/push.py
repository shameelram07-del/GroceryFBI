"""Web Push alerts (works on iPhone for apps added to the Home Screen, iOS 16.4+).

Implements message encryption (RFC 8291, aes128gcm) and VAPID sign-in (RFC 8292)
with the `cryptography` package.
"""

import base64
import json
import os
import struct
import time
import urllib.error
import urllib.parse
import urllib.request

from cryptography.hazmat.primitives import hashes, hmac, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from . import db

KEY_FILE = os.path.join(db.DATA_DIR, "vapid_private.pem")
SUBJECT = os.environ.get("GROCERYFBI_VAPID_SUB", "mailto:groceryfbi@example.com")


def b64u(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def unb64u(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _hmac(key, data):
    h = hmac.HMAC(key, hashes.SHA256())
    h.update(data)
    return h.finalize()


def _raw_public(pub):
    return pub.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)


def vapid_key():
    if os.path.exists(KEY_FILE):
        with open(KEY_FILE, "rb") as f:
            return serialization.load_pem_private_key(f.read(), password=None)
    key = ec.generate_private_key(ec.SECP256R1())
    with open(KEY_FILE, "wb") as f:
        f.write(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    os.chmod(KEY_FILE, 0o600)
    return key


def public_key_b64():
    return b64u(_raw_public(vapid_key().public_key()))


def encrypt(payload: bytes, p256dh: str, auth: str, salt=None, as_key=None):
    """aes128gcm body for one subscription."""
    ua_public = unb64u(p256dh)
    auth_secret = unb64u(auth)
    as_key = as_key or ec.generate_private_key(ec.SECP256R1())
    as_public = _raw_public(as_key.public_key())
    ua_key = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua_public)
    shared = as_key.exchange(ec.ECDH(), ua_key)

    prk_key = _hmac(auth_secret, shared)
    ikm = _hmac(prk_key, b"WebPush: info\x00" + ua_public + as_public + b"\x01")
    salt = salt or os.urandom(16)
    prk = _hmac(salt, ikm)
    cek = _hmac(prk, b"Content-Encoding: aes128gcm\x00\x01")[:16]
    nonce = _hmac(prk, b"Content-Encoding: nonce\x00\x01")[:12]

    ciphertext = AESGCM(cek).encrypt(nonce, payload + b"\x02", None)
    header = salt + struct.pack("!I", 4096) + bytes([len(as_public)]) + as_public
    return header + ciphertext


def _vapid_header(endpoint):
    u = urllib.parse.urlparse(endpoint)
    head = b64u(json.dumps({"typ": "JWT", "alg": "ES256"}, separators=(",", ":")).encode())
    claims = b64u(json.dumps({"aud": f"{u.scheme}://{u.netloc}", "exp": int(time.time()) + 12 * 3600, "sub": SUBJECT},
                             separators=(",", ":")).encode())
    key = vapid_key()
    der = key.sign(f"{head}.{claims}".encode(), ec.ECDSA(hashes.SHA256()))
    r, s = decode_dss_signature(der)
    sig = b64u(r.to_bytes(32, "big") + s.to_bytes(32, "big"))
    return f"vapid t={head}.{claims}.{sig}, k={public_key_b64()}"


def send(sub, title, body, url="/"):
    """Send one alert. Returns False if the subscription is gone and should be removed."""
    payload = json.dumps({"title": title, "body": body, "url": url}).encode()
    data = encrypt(payload, sub["keys"]["p256dh"], sub["keys"]["auth"])
    req = urllib.request.Request(sub["endpoint"], data=data, method="POST", headers={
        "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream",
        "TTL": "86400", "Urgency": "normal", "Authorization": _vapid_header(sub["endpoint"]),
    })
    try:
        urllib.request.urlopen(req, timeout=15).close()
        return True
    except urllib.error.HTTPError as e:
        return e.code not in (404, 410)


def notify_all(title, body, url="/"):
    sent = 0
    for sub in db.list_push():
        try:
            if send(sub, title, body, url):
                sent += 1
            else:
                db.remove_push(sub["endpoint"])
        except Exception:
            pass
    return sent
