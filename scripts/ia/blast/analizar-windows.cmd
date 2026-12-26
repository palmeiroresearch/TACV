@echo off
setlocal
cd /d "%~dp0"
if "%~1"=="" goto help
.venv\Scripts\python.exe estudio.py "%~f1" "%~f1.resultado" --visor
pause
exit /b
:help
echo Arrastra un TAC craneal NIfTI sin contraste y anonimizado sobre este archivo.
echo Solo para investigacion. El informe contiene imagenes.
pause
