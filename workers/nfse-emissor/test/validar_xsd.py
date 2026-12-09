"""Valida um XML de DPS no XSD oficial v1.01 (test/schemas).

Os XSDs publicados usam padrões com '^...$'. Em XML Schema os padrões já são ancorados e '^'/'$'
são literais, então validadores estritos (libxml2) recusam qualquer valor. Antes de validar, este
script tira as âncoras numa cópia temporária — os arquivos em test/schemas ficam como publicados.

Uso: python3 test/validar_xsd.py arquivo1.xml [arquivo2.xml ...]   (sai com 1 se algum for inválido)
"""
import pathlib, re, sys, tempfile, shutil
from lxml import etree

origem = pathlib.Path(__file__).parent / 'schemas'
tmp = pathlib.Path(tempfile.mkdtemp())
for f in origem.glob('*.xsd'):
    txt = f.read_text(encoding='utf-8')
    txt = re.sub(r'(<xs:pattern value=")\^', r'\1', txt)
    txt = re.sub(r'\$("\s*/>)', r'\1', txt)
    (tmp / f.name).write_text(txt, encoding='utf-8')
schema = etree.XMLSchema(etree.parse(str(tmp / 'DPS_v1.01.xsd')))
falhou = False
for arq in sys.argv[1:]:
    ok = schema.validate(etree.parse(arq))
    print(('VALIDO   ' if ok else 'INVALIDO ') + arq)
    for e in schema.error_log:
        print('   linha', e.line, e.message[:300])
    falhou = falhou or not ok
shutil.rmtree(tmp)
sys.exit(1 if falhou else 0)
