//go:build !windows

package main

import "errors"

func isService() bool     { return false }
func runService(c config) {}
func installService(args []string) error {
	return errors.New("Dienst-Installation gibt es nur unter Windows")
}
func removeService() error { return errors.New("Dienst-Installation gibt es nur unter Windows") }

func openBrowser(url string) {}
func noQuickEdit()           {}
