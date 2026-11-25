# Convenience wrapper over the npm scripts (the single source of truth).
# Recipes are tab-indented (a Makefile hard requirement).
# NOTE: `make` is usually absent on a stock Windows machine — Windows users can
# run the underlying npm scripts directly (see README). `make clean` uses the
# POSIX `rm -rf`.

.PHONY: install start dev dist build mac clean test

install:
	npm install

start dev:
	npm start

dist build:
	npm run dist:win

mac:
	npm run dist:mac

test:
	npm test

clean:
	rm -rf node_modules dist
