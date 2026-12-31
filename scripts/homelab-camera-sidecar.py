#!/usr/bin/env python3
"""
Adão Web OS — Sidecar Python Opcional para Câmeras IP RTSP (Laboratório Doméstico).

Uso (zero dependências pip — usa apenas stdlib + ffmpeg do sistema):
    python3 scripts/homelab-camera-sidecar.py --port 8787

Rotas:
    GET /health                  -> {"ok": true, "version": "1.0.0", "ffmpeg": true|false}
    GET /snapshot?url=rtsp://... -> captura 1 frame JPEG da câmera RTSP na LAN
"""

import argparse
import ipaddress
import json
import shutil
import subprocess
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

VERSION = "1.0.0"
FFMPEG_BIN = shutil.which("ffmpeg")


def is_private_lan_host(hostname: str) -> bool:
    if not hostname:
        return False
    host = hostname.strip().lower()
    if host in ("localhost", "::1") or host.endswith(".local") or host.endswith(".lan"):
        return True
    try:
        ip = ipaddress.ip_address(host)
        return ip.is_private or ip.is_loopback or ip.is_link_local
    except ValueError:
        return False


class HomelabSidecarHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        print(f"[ADAO-HOMELAB-SIDECAR] {self.address_string()} - {fmt % args}")

    def _send_json(self, status: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/health":
            self._send_json(
                200,
                {
                    "ok": True,
                    "version": VERSION,
                    "ffmpeg": bool(FFMPEG_BIN),
                },
            )
            return

        if parsed.path == "/snapshot":
            qs = parse_qs(parsed.query)
            target_url = (qs.get("url") or [""])[0].strip()
            target = urlparse(target_url)
            if target.scheme not in ("rtsp", "rtsps") or not is_private_lan_host(target.hostname or ""):
                self._send_json(400, {"ok": False, "error": "Informe uma URL rtsp:// na LAN privada."})
                return
            if not FFMPEG_BIN:
                self._send_json(503, {"ok": False, "error": "ffmpeg não encontrado no PATH do sistema."})
                return

            try:
                proc = subprocess.run(
                    [
                        FFMPEG_BIN,
                        "-rtsp_transport",
                        "tcp",
                        "-i",
                        target_url,
                        "-frames:v",
                        "1",
                        "-f",
                        "image2pipe",
                        "-vcodec",
                        "mjpeg",
                        "-q:v",
                        "5",
                        "pipe:1",
                    ],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    timeout=6,
                    check=False,
                )
                if proc.returncode != 0 or not proc.stdout:
                    err_text = proc.stderr.decode("utf-8", errors="replace").splitlines()[-1:] or ["Falha RTSP"]
                    self._send_json(502, {"ok": False, "error": f"Falha ao capturar frame RTSP: {err_text[0]}"})
                    return

                self.send_response(200)
                self.send_header("Content-Type", "image/jpeg")
                self.send_header("Content-Length", str(len(proc.stdout)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(proc.stdout)
            except subprocess.TimeoutExpired:
                self._send_json(504, {"ok": False, "error": "Timeout ao capturar câmera RTSP."})
            return

        self._send_json(404, {"ok": False, "error": "Rota não encontrada."})


def main():
    parser = argparse.ArgumentParser(description="Adão HomeLab Python RTSP Sidecar")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8787)
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), HomelabSidecarHandler)
    print(f"[ADAO-HOMELAB-SIDECAR] Listening on http://{args.host}:{args.port} (ffmpeg={bool(FFMPEG_BIN)})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
