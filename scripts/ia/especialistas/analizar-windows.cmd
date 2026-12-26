@echo off
setlocal
cd /d "%~dp0"
if "%~1"=="" goto help
echo Solo para investigacion con TAC craneal anonimizado sin contraste.
echo La salida incluye imagenes del estudio.
.venv\Scripts\python.exe motor.py "%~f1" "%~f1.tacv"
if not errorlevel 1 start "" "%~f1.tacv\revision.html"
pause
exit /b
:help
echo Arrastra un TAC de investigacion NIfTI .nii o .nii.gz sobre este archivo.
pause
