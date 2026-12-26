"""Crea la demo Intel desde Linux con Node, pydicom, unzip, zip y rcodesign."""
from hashlib import sha256
import json
from pathlib import Path
import plistlib
import shutil
import struct
from subprocess import check_output, run
import sys
from tempfile import TemporaryDirectory

from pydicom.dataset import Dataset, FileMetaDataset
from pydicom.uid import CTImageStorage, ExplicitVRLittleEndian, generate_uid

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
NAME = 'TACV Demo'
BUNDLE = 'com.palmeiromed.tacv.demo'
VERSION = json.loads((ROOT / 'package.json').read_text())['version']
BUILD = '3'
ELECTRON_SHA = '1c1610dd4f2176690ad8b89a4db62f1beef155c05db372bd5c5c4493f5bc3091'


def sample(folder):
    """Serie sintética de demostración. Se procesa con el lector DICOM habitual."""
    folder.mkdir()
    pixels = check_output(['node', '-e', """
        const { headPhantom } = require('./tests/helpers/head-phantom.js');
        for (let i = 0; i < 32; i++) {
            const t = (i - 15.5) / 16;
            const scale = Math.sqrt(1 - t * t);
            const {frame} = headPhantom({
                semiAP: 109 * scale, semiLR: 86 * scale, noiseSd: 2, seed: i + 1,
                ventricles: Math.abs(t) < 0.42,
                lesion: Math.abs(t) < 0.3 ? {side: 1, ap: 10, lat: 42,
                    radiusPx: 20 * Math.sqrt(1 - (t / 0.3) ** 2), hu: 23} : null
            });
            process.stdout.write(Buffer.from(frame.pixelData.buffer));
        }
    """], cwd=ROOT)
    size = 256 * 256 * 2
    if len(pixels) != size * 32:
        raise ValueError('Longitud inesperada del fantoma')
    d = Dataset()
    d.file_meta = FileMetaDataset()
    d.file_meta.TransferSyntaxUID = ExplicitVRLittleEndian
    d.SOPClassUID = CTImageStorage
    d.StudyInstanceUID = generate_uid()
    d.SeriesInstanceUID = generate_uid()
    d.FrameOfReferenceUID = generate_uid()
    d.PatientName = 'DEMO^SINTETICA'
    d.PatientID = 'FANTOMA'
    d.Modality = 'CT'
    d.ImageType = ['DERIVED', 'SECONDARY', 'AXIAL']
    d.SeriesDescription = 'Fantoma sintetico - SIN USO CLINICO'
    d.SeriesNumber = 1
    d.Rows = d.Columns = 256
    d.PixelSpacing = [0.9, 0.9]
    d.SliceThickness = 5
    d.ImageOrientationPatient = [1, 0, 0, 0, 1, 0]
    d.SamplesPerPixel = 1
    d.PhotometricInterpretation = 'MONOCHROME2'
    d.BitsAllocated = d.BitsStored = 16
    d.HighBit = 15
    d.PixelRepresentation = 1
    d.RescaleIntercept = -1024
    d.RescaleSlope = 1
    d.WindowCenter = 35
    d.WindowWidth = 80
    for i in range(32):
        d.SOPInstanceUID = generate_uid()
        d.file_meta.MediaStorageSOPInstanceUID = d.SOPInstanceUID
        d.ImagePositionPatient = [-115.2, -115.2, i * 5]
        d.InstanceNumber = i + 1
        d.PixelData = pixels[i * size:(i + 1) * size]
        d.save_as(folder / f'demo-{i + 1}.dcm', enforce_file_format=True)


def replace(path, old, new):
    data = path.read_text()
    if data.count(old) != 1:
        raise ValueError(f'Ha cambiado {path.name}: {old}')
    path.write_text(data.replace(old, new))


def viewer(app):
    web = app / 'viewer'
    web.mkdir(parents=True)
    shutil.copy(HERE / 'main.cjs', app)
    (app / 'package.json').write_text(json.dumps(dict(
        name='tacv-demo', productName=NAME, version=VERSION, main='main.cjs')))
    files = check_output(['git', 'ls-files', 'index.html', 'css', 'js', 'lib', 'icons'],
                         cwd=ROOT, text=True)
    for file in files.splitlines():
        if Path(file).suffix in {'.js', '.css', '.html', '.png', '.woff2', '.wasm'}:
            (web / file).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / file, web / file)
    # Solo cambiamos la copia. Los recursos viajan dentro de la app, sin PWA.
    replace(web / 'js/app.js', '    registerSW();', '')
    html = web / 'index.html'
    replace(html, '<link rel="manifest" href="manifest.json">',
            '<style>#btnPacsPanel, label:has([data-cid="btn-pacs-panel"]) {display:none!important}'
            '#demoButton {display:flex;margin:0 auto 12px}'
            '#btnWelcomeOpen {background:transparent;color:var(--brand-accent);'
            'border:1px solid currentColor;box-shadow:none}</style>')
    replace(html, 'TAC Viewer — Visor DICOM Avanzado', f'TACV Demo {VERSION} ({BUILD}) — Sin uso clínico')
    replace(html, 'id="clDirInput" webkitdirectory multiple accept=".dcm"',
            'id="clDirInput" webkitdirectory multiple data-session-only')
    replace(html, 'title="Reindexar carpeta"', 'title="Volver a seleccionar la carpeta"')
    replace(html, 'Visor DICOM avanzado', 'Demo técnica · Sin uso clínico')
    replace(html, '<div class="welcome-actions">', '<div class="welcome-actions">'
            '<button class="btn-welcome-open" id="demoButton">Cargar demo sintética</button>')
    replace(html, '</body>', '<script defer src="demo.js"></script>\n</body>')
    shutil.copy(HERE / 'demo.js', web)
    sample(web / 'sample')


def rename(bundle, label, identifier):
    contents = bundle / 'Contents'
    plist = contents / 'Info.plist'
    info = plistlib.loads(plist.read_bytes())
    (contents / 'MacOS' / bundle.stem).rename(contents / 'MacOS' / label)
    info.update(CFBundleName=label, CFBundleDisplayName=label, CFBundleExecutable=label,
                CFBundleIdentifier=identifier, CFBundleVersion=BUILD,
                CFBundleShortVersionString=VERSION)
    if label == NAME:
        info.pop('ElectronAsarIntegrity')
        info['LSApplicationCategoryType'] = 'public.app-category.utilities'
        info.pop('NSAppTransportSecurity', None)
    plist.write_bytes(plistlib.dumps(info))
    return bundle.rename(bundle.with_name(label + '.app'))


def build(runtime, output):
    if sha256(runtime.read_bytes()).hexdigest() != ELECTRON_SHA:
        raise ValueError('Se requiere Electron 45.7.0 darwin-x64 con el SHA-256 oficial')
    with TemporaryDirectory() as tmp:
        work = Path(tmp)
        run(['unzip', '-q', runtime], cwd=work, check=True)
        bundle = rename(work / 'Electron.app', NAME, BUNDLE)
        contents = bundle / 'Contents'
        for helper in list((contents / 'Frameworks').glob('Electron Helper*.app')):
            suffix = helper.stem.split('(')[-1].rstrip(')').lower() if '(' in helper.stem else 'main'
            rename(helper, helper.stem.replace('Electron', NAME), BUNDLE + '.helper.' + suffix)
        res = contents / 'Resources'
        (res / 'default_app.asar').unlink()
        for item in ('LICENSE', 'LICENSES.chromium.html'):
            shutil.copy(work / item, res)
        icon = (ROOT / 'icons/icon-512.png').read_bytes()
        (res / 'electron.icns').write_bytes(
            struct.pack('>4sI4sI', b'icns', len(icon)+16, b'ic09', len(icon)+8) + icon)
        viewer(res / 'app')
        run(['rcodesign', 'sign', bundle], check=True)
        # -y conserva los enlaces simbólicos de los frameworks de macOS.
        run(['zip', '-qry', work / 'demo.zip', bundle.name], cwd=work, check=True)
        output.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(work / 'demo.zip', output / f'TACV-Demo-{VERSION}-r{BUILD}-Intel.zip')


if __name__ == '__main__':
    build(Path(sys.argv[1]).resolve(), ROOT / 'dist' / 'mac')
