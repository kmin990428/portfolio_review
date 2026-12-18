@echo off
chcp 65001 >nul
cd /d "%~dp0"
python tj.py import
python tj.py serve
pause
