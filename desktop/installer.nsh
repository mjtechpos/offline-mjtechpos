; let the shop's phones reach the host through Windows Firewall (local network only)
!macro customInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="MjTech POS Host"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="MjTech POS Host" dir=in action=allow protocol=TCP localport=4800 remoteip=localsubnet'
!macroend
!macro customUnInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="MjTech POS Host"'
!macroend
