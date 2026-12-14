#!/usr/bin/env python3
"""Verify public trust, IP SAN and >24h certificate lifetime (no insecure mode)."""
import datetime
import socket
import ssl


def main():
    address = '13.62.247.76'
    context = ssl.create_default_context()
    with socket.create_connection((address, 443), timeout=10) as connection:
        with context.wrap_socket(connection, server_hostname=address) as tls:
            certificate = tls.getpeercert()
    expires = ssl.cert_time_to_seconds(certificate['notAfter'])
    remaining = expires - datetime.datetime.now(datetime.timezone.utc).timestamp()
    if ('IP Address', address) not in certificate['subjectAltName']:
        raise SystemExit('TLS check failed: IP SAN missing')
    if remaining < 24 * 60 * 60:
        raise SystemExit('TLS check failed: certificate expires in under 24 hours')
    print(f'TLS verified for {address}; expires {certificate["notAfter"]}')


if __name__ == '__main__':
    main()
