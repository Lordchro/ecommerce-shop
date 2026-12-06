@echo off
title TechShop - Serveur local
cd /d "c:\Users\chron\.cline\data\workspaces\chat\ecommerce-shop"

echo ==============================================
echo    TechShop - Demarrage du serveur local
echo ==============================================
echo.
echo Dossier : %CD%
echo URL     : http://localhost:3000
echo.

REM Ouvre le navigateur 2 secondes apres le lancement (fenetre minimisee, en arriere-plan)
start "" /min cmd /c "timeout /t 2 >nul & start http://localhost:3000"

REM Lance le serveur dans cette fenetre (Ctrl+C pour arreter)
npm start

REM La fenetre reste ouverte en cas d'erreur
echo.
echo Le serveur s'est arrete.
pause