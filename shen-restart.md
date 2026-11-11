4750 看板

Stop-Process -Id (Get-NetTCPConnection -LocalPort 4750 -State Listen).OwningProcess -Force
Start-Process -FilePath "D:\code\my-openmontage\.venv\Scripts\python.exe" `
  -ArgumentList "-m","backlot","serve","--port","4750" `
  -WorkingDirectory "D:\code\my-openmontage" -WindowStyle Hidden





3002 Studio
Stop-Process -Id (Get-NetTCPConnection -LocalPort 3002 -State Listen).OwningProcess -Force
cd D:\code\my-openmontage\projects\local-llm-deployment-30s\hyperframes
npx hyperframes preview --port 3002 --no-open


自检：
D:\code\my-openmontage\.venv\Scripts\python.exe -c "import json;from tools.tool_registry import registry;registry.discover();print(json.dumps(registry.provider_menu_summary()['capabilities'],ensure_ascii=False,indent=2))"