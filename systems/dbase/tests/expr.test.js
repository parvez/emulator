// dBase values, dates and expressions.
'use strict';

module.exports = async function (t) {
  t.load('systems/dbase/engine/values.js');
  t.load('systems/dbase/engine/expr.js');
  const DB = window.DB;

  const settings = over => Object.assign({ exact: false, decimals: 2, date: 'AMERICAN', century: false }, over || {});
  const vars = new Map();
  const env = over => ({
    settings: settings(over),
    lookup(name) { if (vars.has(name)) return vars.get(name); throw new DB.Error('Variable not found.'); },
    today() { return DB.julian(1999, 2, 1); }
  });
  const ev = (text, over) => DB.evaluate(DB.parseExpr(text), env(over));
  const show = (text, over) => DB.display(ev(text, over), settings(over));
  const same = (text, want, over) => { let got; try { got = show(text, over); } catch (e) { got = 'ERROR ' + e.message; } t.check(got === want, `? ${text}  expected "${want}", got "${got}"`); };
  const fails = (text, msg, over) => { let got = null; try { ev(text, over); } catch (e) { got = e.message; } t.check(got === msg, `${text} fails with "${msg}", got ${JSON.stringify(got)}`); };

  t.section('Numbers');
  same('7', '         7');
  same('-7', '        -7');
  same('10/3', '         3.33');
  same('1.5+1', '         2.5');
  same('2+3*4', '        14');
  same('(2+3)*4', '        20');
  same('2**3', '         8');
  same('2^3', '         8');
  same('1.25*2', '         2.50');
  same('INT(-3.7)', '        -3');
  same('ROUND(2.345,2)', '         2.35');
  same('MOD(7,3)', '         1');
  same('MOD(-7,3)', '         2');
  same('ABS(-4)', '         4');
  same('SQRT(16)', '         4.00');
  same('MAX(3,9)', '         9');
  same('MIN(3,9)', '         3');

  t.section('Strings');
  same('STR(42)', '        42');
  same('STR(3.14159,6,2)', '  3.14');
  same('STR(123456,3)', '***');
  same('VAL("12.5abc")', '        12.5');
  same('VAL("  7")', '         7');
  same('VAL("abc")', '         0');
  same('SUBSTR("HELLO",2,3)', 'ELL');
  same('SUBSTR("HELLO",4)', 'LO');
  same('LEFT("HELLO",2)+RIGHT("HELLO",2)', 'HELO');
  same('AT("L","HELLO")', '         3');
  same('"EL" $ "HELLO"', '.T.');
  same('"[" + LTRIM("  a ") + "][" + RTRIM(" a  ") + "][" + TRIM("b ") + "]"', '[a ][ a][b]');
  same('UPPER("aBc")+LOWER("DeF")', 'ABCdef');
  same('LEN(SPACE(3))', '         3');
  same('REPLICATE("ab",3)', 'ababab');
  same('CHR(65)+STR(ASC("B"),3)', 'A 66');
  same('"ab  " - "cd"', 'abcd  ');
  same("'single' + [square]", 'singlesquare');
  same('TRANSFORM(1234.5,"9,999.99")', '1,234.50');
  same('TRANSFORM("abc","@!")', 'ABC');
  same('IIF(.T.,"yes","no")', 'yes');
  same('TYPE("NOPE")', 'U');
  same('TYPE("1+1")', 'N');

  t.section('Comparing strings');
  same('"abc" = "ab"', '.T.');
  same('"ab" = "abc"', '.F.');
  same('"abc" = ""', '.T.');
  same('"abc" # "ab"', '.F.');
  same('"abc" = "ab"', '.F.', { exact: true });
  same('"abc   " = "abc"', '.T.', { exact: true });
  same('"abc" = "abc   "', '.T.', { exact: true });
  same('"B" > "A" .AND. "a" > "B"', '.T.');

  t.section('Logic');
  same('.NOT. .F. .AND. .T. .OR. .F.', '.T.');
  same('.T. .AND. .F. .OR. .T.', '.T.');
  same('.NOT. 5 > 3', '.F.');
  same('5 <> 3 .AND. 5 >= 5 .AND. 3 <= 2', '.F.');

  t.section('Dates');
  const brit = { date: 'BRITISH', century: true };
  same('DTOC(CTOD("1/ 2/1999"))', '01/02/1999', brit);
  same('DOW(CTOD("1/2/1999"))', '         2', brit);
  same('CMONTH(CTOD("1/2/1999")) + " " + CDOW(CTOD("1/2/1999"))', 'February Monday', brit);
  same('STR(DAY(CTOD("1/2/1999")),2) + STR(MONTH(CTOD("1/2/1999")),3) + STR(YEAR(CTOD("1/2/1999")),5)', ' 1  2 1999', brit);
  same('CTOD("31/12/99") - CTOD("1/1/99")', '       364', brit);
  same('DTOC(CTOD("1/1/99") + 31)', '01/02/1999', brit);
  same('DTOC(CTOD("12/25/98"))', '12/25/98');
  same('DTOC(CTOD(""))', '  /  /  ');
  same('DTOC(CTOD("31/02/99"))', '  /  /    ', brit);
  same('CTOD("1/1/99") < CTOD("2/1/99")', '.T.', brit);
  same('DATE()', '02/01/99');
  same('CTOD("02/01/99")', '02/01/99');

  t.section('Variables and errors');
  vars.set('X', DB.N(5));
  vars.set('NAME', 'Ada ');
  same('X * 2', '        10');
  same('TRIM(NAME) + "!"', 'Ada!');
  fails('"1" + 1', 'Data type mismatch.');
  fails('NOPE + 1', 'Variable not found.');
  fails('FOO(1)', 'Invalid function name.');
  fails('1 +', 'Syntax error.');
  fails('SUBSTR("A")', 'Invalid function argument.');
};
