#!/usr/bin/env bash
BASE="${BASE:-http://localhost:3001}"
U="${CHC_USER:-admin}"; P="${CHC_PASS:-password123}"
login()  { curl -s -i -X POST "$BASE/auth/login" -H "Content-Type: application/json" -d "{\"username\":\"$U\",\"password\":\"$P\"}"; }
refresh(){ curl -s -i -X POST "$BASE/auth/refresh" -H "Cookie: refreshToken=$1"; }
logout() { curl -s -i -X POST "$BASE/auth/logout" -H "Cookie: refreshToken=$1"; }
code()   { head -1 | awk '{print $2}'; }
cookie() { grep -i '^set-cookie: refreshToken=' | head -1 | sed -E 's/^[Ss]et-[Cc]ookie: refreshToken=([^;]*).*/\1/' | tr -d '\r'; }
check()  { [ "$2" = "$3" ] && echo "PASS  $1 ($2)" || echo "FAIL  $1 (got $2, expected $3)"; }

part1() {
  A=$(login | cookie); [ -z "$A" ] && { echo "Login gave no cookie (wrong password, lockout, or rate limit)"; exit 1; }
  R=$(refresh "$A"); check "refresh with A" "$(echo "$R" | code)" 201; B=$(echo "$R" | cookie)
  check "quick replay of A" "$(refresh "$A" | code)" 401
  R=$(refresh "$B"); check "refresh with B" "$(echo "$R" | code)" 201; C=$(echo "$R" | cookie)
  echo "Waiting 15s..."; sleep 15
  check "late replay of A" "$(refresh "$A" | code)" 401
  check "C after chain ended" "$(refresh "$C" | code)" 401
  D=$(login | cookie); check "logout" "$(logout "$D" | code)" 204
  check "refresh after logout" "$(refresh "$D" | code)" 401
  E=$(login | cookie); logout "${E%?}z" >/dev/null
  check "wrong-secret logout keeps session" "$(refresh "$E" | code)" 201
  check "no cookie" "$(curl -s -i -X POST "$BASE/auth/refresh" | code)" 401
  check "garbage cookie" "$(refresh abc | code)" 401
}
part2() {
  F=$(login | cookie); for i in 1 2 3 4 5; do login >/dev/null; done
  check "first of 6 sessions is gone (cap 5)" "$(refresh "$F" | code)" 401
}
case "$1" in part1) part1;; part2) part2;; *) echo "Usage: bash scripts/test-sessions.sh part1|part2";; esac
