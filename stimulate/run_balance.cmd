@echo off
chcp 65001 >nul
cd /d "%~dp0.."
python stimulate\balance_suite.py --repeats 50 --hz 60 --workers 4
if errorlevel 1 (
  echo.
  echo 测试失败，请检查 Python 3 是否已安装。
  pause
  exit /b 1
)
start "" "stimulate\balance_report.html"
