"""Envia a Jaroje OS los fichajes del checador ZKTeco. SOLO LEE el aparato.

  python enviar_checador.py --configurar   (una vez: pide la clave)
  python enviar_checador.py                (envia ahora)
  python enviar_checador.py --instalar     (envia solo cada 10 minutos, con tareas de Windows)
"""
import configparser
import getpass
import json
import logging
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta
from logging.handlers import RotatingFileHandler
from pathlib import Path

CARPETA = Path(__file__).resolve().parent
CONFIG = CARPETA / "checador.ini"
ESTADO = CARPETA / "checador_estado.json"
REGISTRO = CARPETA / "checador.log"
LOTE = 500
FORMATO = "%Y-%m-%d %H:%M:%S"


def configurar():
    ini = configparser.ConfigParser(interpolation=None)
    ini["checador"] = {
        "ip": input("IP del checador [192.168.0.151]: ").strip() or "192.168.0.151",
        "puerto": "4370",
        "clave_checador": getpass.getpass("Clave del checador (Enter si no tiene): ").strip() or "0",
        "url": input("Direccion de la app [https://jaroje-app.vercel.app]: ").strip() or "https://jaroje-app.vercel.app",
        "clave_app": getpass.getpass("Clave CHECADOR_KEY (la misma que en Vercel; no se ve al pegarla): ").strip(),
    }
    if not ini["checador"]["url"].startswith("https://"):
        sys.exit("La direccion debe empezar por https://")
    with open(CONFIG, "w", encoding="utf-8") as archivo:
        ini.write(archivo)
    print(f"Guardado en {CONFIG}. Ese archivo tiene la clave: no lo compartas.")


def instalar():
    programa = shutil.which("pythonw") or shutil.which("python")
    orden = f'"{programa}" "{Path(__file__).resolve()}"'
    subprocess.run(["schtasks", "/create", "/f", "/sc", "minute", "/mo", "10", "/tn", "Jaroje checador", "/tr", orden], check=True)
    print("Listo: se enviara cada 10 minutos mientras este usuario tenga la sesion abierta.")


def enviar_lote(url, clave, serial, fichajes):
    peticion = urllib.request.Request(
        url.rstrip("/") + "/api/checador/sync",
        data=json.dumps({"serial": serial, "punches": fichajes}).encode(),
        headers={"Content-Type": "application/json", "x-checador-key": clave, "User-Agent": "checador"},
    )
    try:
        with urllib.request.urlopen(peticion, timeout=60) as respuesta:
            return json.load(respuesta)["added"]
    except urllib.error.HTTPError as error:
        raise RuntimeError(f"La app respondio {error.code}: {error.read().decode(errors='replace')[:200]}") from None


def enviar():
    from zk import ZK

    ini = configparser.ConfigParser(interpolation=None)
    if not ini.read(CONFIG, encoding="utf-8"):
        raise RuntimeError("Falta configurar: python enviar_checador.py --configurar")
    datos = ini["checador"]

    conn = ZK(datos["ip"], port=datos.getint("puerto"), timeout=30, password=datos.getint("clave_checador"), ommit_ping=True).connect()
    try:
        serial = conn.get_serialnumber()
        nombres = {u.user_id: u.name for u in conn.get_users()}
        registros = conn.get_attendance()
    finally:
        conn.disconnect()

    # Normalmente solo lo nuevo, con 3 dias de margen (la app ignora los repetidos). Una vez al dia, todo: asi no se pierde
    # nada si alguien cambia la hora del checador o si algo fallo en la app.
    hoy = datetime.now().strftime("%Y-%m-%d")
    desde = datetime.min
    try:
        estado = json.loads(ESTADO.read_text())
        if estado["completo"] == hoy:
            desde = datetime.strptime(estado["ultimo"], FORMATO) - timedelta(days=3)
    except (OSError, ValueError, KeyError, TypeError):
        pass  # sin archivo o estropeado (corte de luz): se envia todo
    pendientes = sorted((r for r in registros if r.timestamp >= desde), key=lambda r: r.timestamp)
    fichajes = [
        {"n": str(r.user_id), "name": nombres.get(r.user_id, ""), "at": r.timestamp.strftime(FORMATO), "type": r.punch}
        for r in pendientes
    ]

    nuevos = 0
    for inicio in range(0, len(fichajes), LOTE):
        nuevos += enviar_lote(datos["url"], datos["clave_app"], serial, fichajes[inicio:inicio + LOTE])
    # Si el reloj del checador se adelantara, no se salta lo que venga despues
    ultimo = min(pendientes[-1].timestamp, datetime.now()) if pendientes else datetime.now()
    ESTADO.write_text(json.dumps({"ultimo": ultimo.strftime(FORMATO), "completo": hoy}))
    logging.info("Leidos %s, enviados %s, nuevos %s", len(registros), len(fichajes), nuevos)


def main():
    if "--configurar" in sys.argv:
        return configurar()
    if "--instalar" in sys.argv:
        return instalar()

    salidas = [RotatingFileHandler(REGISTRO, maxBytes=200_000, backupCount=1, encoding="utf-8")]
    if sys.stdout:  # con pythonw (tarea programada) no hay pantalla
        salidas.append(logging.StreamHandler(sys.stdout))
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", handlers=salidas)
    try:
        enviar()
    except Exception as error:
        logging.error("No se pudo enviar: %s", error)
        sys.exit(1)


if __name__ == "__main__":
    main()
