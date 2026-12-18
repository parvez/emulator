' hardware: pages, PCOPY, POKE A000, OUT DAC, SCREEN(), PMAP, VARPTR/BSAVE/BLOAD, sprite from DATA
SCREEN 13
DEF SEG = &HA000
POKE 0, 15: POKE 321, 4
DEF SEG
a = POINT(0, 0): b = POINT(1, 1)
OUT &H3C8, 4: OUT &H3C9, 63: OUT &H3C9, 0: OUT &H3C9, 63
OUT &H3C7, 4: r = INP(&H3C9): g = INP(&H3C9)
DIM spr%(1 TO 20)
FOR i = 1 TO 6: READ spr%(i): NEXT
PUT (100, 100), spr%(1), PSET
c = POINT(101, 100)
LOCATE 5, 1: PRINT "Hi";
ch = SCREEN(5, 1)
DIM buf%(10)
LINE (0, 50)-(9, 50), 9
GET (0, 50)-(9, 50), buf%
DEF SEG = VARSEG(buf%(0)): BSAVE "SPR.BSV", VARPTR(buf%(0)), 22: DEF SEG
DIM buf2%(10)
DEF SEG = VARSEG(buf2%(0)): BLOAD "SPR.BSV", VARPTR(buf2%(0)): DEF SEG
PUT (0, 60), buf2%, PSET
d = POINT(5, 60)
r$ = STR$(a) + STR$(b) + STR$(r) + STR$(g) + STR$(c) + STR$(ch) + STR$(d) + STR$(PMAP(10, 0))
SCREEN 7, , 1, 0
PRINT "on page 1"
PCOPY 1, 0
SCREEN 7, , 0, 0
e = SCREEN(1, 1)
SCREEN 0
WIDTH 40, 25: PRINT "forty"; POS(0); CSRLIN
PRINT "A"; r$
PRINT "B"; e
DATA 16, 2, &H0504, &H0706, 0, 0
