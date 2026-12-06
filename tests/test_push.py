"""Round-trip check of the Web Push encryption, decrypting as the phone would (RFC 8291)."""

import json
import os
import struct
import tempfile

os.environ.setdefault("GROCERYFBI_DATA", tempfile.mkdtemp())

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app import push


def phone_decrypt(body, ua_key, auth_secret):
    salt, rs, idlen = body[:16], struct.unpack("!I", body[16:20])[0], body[20]
    as_public = body[21:21 + idlen]
    ciphertext = body[21 + idlen:]
    assert rs == 4096
    shared = ua_key.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), as_public))
    ua_public = push._raw_public(ua_key.public_key())
    prk_key = push._hmac(auth_secret, shared)
    ikm = push._hmac(prk_key, b"WebPush: info\x00" + ua_public + as_public + b"\x01")
    prk = push._hmac(salt, ikm)
    cek = push._hmac(prk, b"Content-Encoding: aes128gcm\x00\x01")[:16]
    nonce = push._hmac(prk, b"Content-Encoding: nonce\x00\x01")[:12]
    plain = AESGCM(cek).decrypt(nonce, ciphertext, None)
    assert plain.endswith(b"\x02")
    return plain[:-1]


def test_round_trip():
    ua_key = ec.generate_private_key(ec.SECP256R1())
    auth = os.urandom(16)
    msg = json.dumps({"title": "Coffee is cheap", "body": "Lowest in 8 weeks"}).encode()
    body = push.encrypt(msg, push.b64u(push._raw_public(ua_key.public_key())), push.b64u(auth))
    assert phone_decrypt(body, ua_key, auth) == msg


def test_vapid_signature_verifies():
    header = push._vapid_header("https://web.push.apple.com/abc")
    token = header.split("t=")[1].split(",")[0]
    k = header.split("k=")[1]
    head, claims, sig = token.split(".")
    raw = push.unb64u(sig)
    der = encode_dss_signature(int.from_bytes(raw[:32], "big"), int.from_bytes(raw[32:], "big"))
    pub = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), push.unb64u(k))
    pub.verify(der, f"{head}.{claims}".encode(), ec.ECDSA(hashes.SHA256()))
    assert json.loads(push.unb64u(claims))["aud"] == "https://web.push.apple.com"
