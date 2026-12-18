DECLARE FUNCTION Fact# (n%)
DECLARE FUNCTION Twice$ (s$)
DECLARE SUB Bump (x%)
DEFINT A-Z
CONST PI = 3.14159, GREETING$ = "Hi", BIG& = 100000
TYPE Pt
  x AS INTEGER
  y AS INTEGER
  tag AS STRING * 4
END TYPE
DIM SHARED total AS LONG, pts(1 TO 3) AS Pt
DIM p AS Pt
DEF FNsq (v) = v * v
p.x = 5: p.y = 7: p.tag = "abcdefg"
pts(2) = p: pts(2).x = 9
PRINT "A"; p.x; p.y; "["; p.tag; "]"; pts(2).x; pts(2).y; LEN(p)
PRINT "B"; Fact#(10); Twice$("ab"); FNsq(7)
FOR i = 1 TO 3: Bump i: NEXT
PRINT "C"; total
RESTORE Second
READ a$, b, c!
PRINT "D "; a$; b; c!
ON ERROR GOTO Oops
x = 1 / 0
PRINT "E after"; ERR
k = 40000
PRINT "F"; Counter; Counter; Counter
PRINT USING "G ##.## & !"; 3.14159; "yes"; "Zed"
SELECT CASE 7
CASE 1 TO 5: PRINT "H no"
CASE IS > 6: PRINT "H yes"
END SELECT
PRINT "I"; PI; GREETING$; BIG&
END
Oops:
PRINT "err"; ERR; "line"; ERL
RESUME NEXT
DATA "skip", 1, 2
Second:
DATA "hello, world", 42, 2.5
FUNCTION Fact# (n%)
  IF n% <= 1 THEN Fact# = 1 ELSE Fact# = n% * Fact#(n% - 1)
END FUNCTION
FUNCTION Twice$ (s$)
  Twice$ = s$ + s$
END FUNCTION
SUB Bump (x%)
  SHARED total AS LONG
  total = total + x% * 10
END SUB
FUNCTION Counter
  STATIC n
  n = n + 1
  Counter = n
END FUNCTION
