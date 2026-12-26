@echo off
setlocal
cd /d "%~dp0"
py -3.12 -m venv .venv || goto error
.venv\Scripts\python.exe -m pip install --no-index --no-deps --find-links=win -r requirements.txt || goto error
.venv\Scripts\python.exe -c "from motor import check, NAME; check(NAME)" || goto error
echo Motor instalado. Uso exclusivo de investigacion.
pause
exit /b 0
:error
echo Comprueba Python 3.12 x64, los paquetes locales y la integridad de los pesos.
pause
exit /b 1
