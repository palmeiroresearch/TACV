@echo off
setlocal
cd /d "%~dp0"
py -3.12 -m venv .venv || goto error
.venv\Scripts\python.exe -m pip install --no-index --no-deps --find-links=win -r requirements-offline.txt || goto error
.venv\Scripts\python.exe -c "import motor, json; data=json.loads(motor.verified(motor.ROOT/'pesos'/'modelos.json',motor.MANIFEST)); [motor.compile_model(motor.ROOT/'pesos',k,v,2) for k,v in data.items()]" || goto error
echo Motor y modelos verificados. Solo investigacion.
pause
exit /b 0
:error
echo Comprueba el ZIP, Python 3.12 x64 y el entorno Visual C++.
pause
exit /b 1
