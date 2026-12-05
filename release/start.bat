@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo.
echo ============================================
echo   FuckTheCode 本地版
echo ============================================
echo.

where node >nul 2>nul
if %errorlevel%==0 (
  echo [1/1] 检测到 Node.js，使用 Node 服务器启动...
  echo.
  node "%~dp0server.mjs"
  goto :end
)

where python >nul 2>nul
if %errorlevel%==0 (
  echo [1/1] 未检测到 Node.js，回退到 Python 服务器...
  echo.
  python "%~dp0server.py"
  goto :end
)

where py >nul 2>nul
if %errorlevel%==0 (
  echo [1/1] 未检测到 Node.js，回退到 Python 启动器 ^(py^)...
  echo.
  py "%~dp0server.py"
  goto :end
)

echo [错误] 未找到 Node.js 或 Python。
echo.
echo 本程序需要一个运行时来启动本地服务器。请安装以下任意一个：
echo   - Node.js 18+:  https://nodejs.org/
echo   - Python 3.8+:  https://www.python.org/downloads/
echo.
echo 安装后重新双击本文件即可。
echo.
pause

:end
