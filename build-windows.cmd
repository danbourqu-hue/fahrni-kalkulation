@echo off
rem Baut dist\kalkulation.exe (Go 1.24 oder neuer erforderlich)
set GOOS=windows
set GOARCH=amd64
set CGO_ENABLED=0
go build -trimpath -ldflags "-s -w" -o dist\kalkulation.exe .\cmd\kalkulation
