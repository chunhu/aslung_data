"""Read the source MySQL TLS chain without sending credentials."""

import hashlib
import socket
import ssl
import struct
import sys


def receive(sock, length):
    buffer = bytearray()
    while len(buffer) < length:
        chunk = sock.recv(length - len(buffer))
        if not chunk:
            raise ValueError("Unexpected end of the MySQL greeting")
        buffer.extend(chunk)
    return bytes(buffer)


host, port, ca_sha256, leaf_sha256 = sys.argv[1:]
with socket.create_connection((host, int(port)), timeout=8) as sock:
    header = receive(sock, 4)
    size = int.from_bytes(header[:3], "little")
    if not 15 <= size <= 8192:
        raise ValueError("Invalid MySQL greeting size")
    greeting = receive(sock, size)
    if greeting[0] != 10:
        raise ValueError("Expected a MySQL handshake v10")
    offset = greeting.index(0, 1)
    flags = int.from_bytes(greeting[offset + 14:offset + 16], "little")
    if not flags & 2048:
        raise ValueError("Source MySQL did not offer TLS")
    request = struct.pack("<IIB23x", 512 | 2048 | (flags & 32768), 16777216, 45)
    sock.sendall(len(request).to_bytes(3, "little") + b"\x01" + request)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE
    with context.wrap_socket(sock, server_hostname=host) as secure:
        chain = secure.get_unverified_chain()
        if (hashlib.sha256(chain[0]).hexdigest() != leaf_sha256
                or hashlib.sha256(chain[-1]).hexdigest() != ca_sha256):
            raise ValueError("Source certificates do not match the approved fingerprints")
        sys.stdout.write(ssl.DER_cert_to_PEM_cert(chain[-1]))
