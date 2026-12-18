' files: random access with FIELD, binary GET/PUT, MKI$/CVI, INPUT$ from a file
OPEN "R.DAT" FOR RANDOM AS #1 LEN = 10
FIELD #1, 4 AS nm$, 6 AS rest$
LSET nm$ = "Bob": RSET rest$ = "42"
PUT #1, 2
LSET nm$ = "Al": LSET rest$ = "x"
PUT #1, 1
GET #1, 2
PRINT "A["; nm$; "]["; rest$; "]"; LOF(1); LOC(1)
CLOSE #1
OPEN "B.DAT" FOR BINARY AS #2
v% = -2: PUT #2, , v%
s$ = "hey": PUT #2, , s$
d# = 1.5: PUT #2, 1, v%
GET #2, 1, w%
t$ = SPACE$(3): GET #2, 3, t$
PRINT "B"; w%; t$; LOF(2); CVI(MKI$(1234)); CVS(MKS$(2.5))
CLOSE
OPEN "T.TXT" FOR OUTPUT AS #3: PRINT #3, "line one": WRITE #3, "q", 5: CLOSE #3
OPEN "T.TXT" FOR INPUT AS #3: LINE INPUT #3, l$: INPUT #3, q$, n: CLOSE #3
OPEN "T.TXT" FOR BINARY AS #3: c$ = INPUT$(4, #3): CLOSE #3
PRINT "C "; l$; "|"; q$; n; "|"; c$
FILES "*.DAT"
END
