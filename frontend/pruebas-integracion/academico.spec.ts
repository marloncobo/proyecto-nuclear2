import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  Api,
  datosCaso,
  espacio,
  fecha,
  prepararCaso,
  prepararSesion,
  type Sesion,
} from './soporte';

test('CP-AC-004 · el servicio devuelve un catálogo vacío en una base recién iniciada', async ({
  request,
}) => {
  test.skip(
    process.env['PSICOAPP_E2E_CATALOGO_VACIO'] !== '1',
    'Requiere un esquema recién creado. Ejecutar antes de generar datos.',
  );
  const api = new Api(request);
  const docente = await api.docente(await api.admin(), false);
  expect(await api.enviar('GET', '/academico/espacios', 200, docente.token)).toEqual([]);
});

test('CP-AC-005 · docentes distintos consultan los mismos espacios en orden', async ({
  request,
}) => {
  const api = new Api(request);
  const admin = await api.admin();
  const [docente, otro] = await Promise.all([api.docente(admin, false), api.docente(admin, false)]);
  const ruta = '/academico/espacios';
  const sufijo = randomUUID().slice(0, 8);
  const casos = [
    { nombre: 'Zulu ' + sufijo, periodo: '2027-2' },
    { nombre: 'Beta ' + sufijo, periodo: '2027-1' },
    { nombre: 'Alfa ' + sufijo, periodo: '2027-1' },
  ];
  const ids: string[] = [];
  for (const datos of casos) {
    ids.push((await api.enviar<{ id: string }>('POST', ruta, 201, docente.token, datos)).id);
  }
  for (const usuario of [docente, otro]) {
    const listado = await api.enviar<Array<{ id: string }>>('GET', ruta, 200, usuario.token);
    expect(listado.filter((x) => ids.includes(x.id)).map((x) => x.id)).toEqual([...ids].reverse());
  }
});

test('CP-AC-001/002/003/006/007 · espacios, límites, consulta y permisos', async ({ request }) => {
  const api = new Api(request);
  const admin = await api.admin();
  const docente = await api.docente(admin, false);
  const e = await api.estudiante(docente.token);
  const ruta = '/academico/espacios';
  const datos = {
    nombre: '  Psicología ' + randomUUID().slice(0, 8) + '  ',
    periodo: ' 2026-2 ',
    estudiantes: [],
  };
  const { id } = await api.enviar<{ id: string }>('POST', ruta, 201, docente.token, datos);
  expect(await api.enviar('GET', ruta + '/' + id, 200, docente.token)).toMatchObject({
    id,
    nombre: datos.nombre.trim(),
    periodo: datos.periodo.trim(),
  });
  const maximo = { nombre: randomUUID() + 'n'.repeat(114), periodo: 'p'.repeat(30) };
  const limite = await api.enviar<{ id: string }>('POST', ruta, 201, docente.token, maximo);
  expect(await api.enviar('GET', ruta + '/' + limite.id, 200, docente.token)).toMatchObject(maximo);
  const catalogo = await api.enviar('GET', ruta, 200, docente.token);
  for (const invalido of [
    { nombre: '' },
    { nombre: ' ' },
    { periodo: '' },
    { periodo: ' ' },
    { nombre: undefined },
    { periodo: undefined },
    { nombre: 'n'.repeat(151) },
    { periodo: 'p'.repeat(31) },
  ])
    await api.enviar('POST', ruta, 400, docente.token, { ...maximo, ...invalido });
  await api.enviar('GET', ruta + '/' + randomUUID(), 404, docente.token);
  await api.enviar('POST', ruta, 403, e.token, datos);
  await api.enviar('GET', ruta, 403, e.token);
  await api.enviar('GET', ruta, 401);
  expect(await api.enviar('GET', ruta, 200, docente.token)).toEqual(catalogo);
});

test('CP-AC-008/009 · editar espacio libre y conservar sesión y convocados tras vincularlo', async ({
  request,
}) => {
  const api = new Api(request);
  const docente = await api.docente(await api.admin());
  const estudiantes = await Promise.all([
    api.estudiante(docente.token),
    api.estudiante(docente.token),
  ]);
  const caso = await prepararCaso(api, docente);
  const inicial = await espacio(api, docente, estudiantes);
  const editar = '/academico/espacios/' + inicial.id;
  const datos = {
    nombre: 'QA editado ' + randomUUID().slice(0, 8),
    periodo: '2027-1',
    estudiantes: estudiantes.map((e) => e.id),
  };
  const esperado = { ...datos, estudiantes: expect.arrayContaining(datos.estudiantes) };
  expect(await api.enviar('PUT', editar, 200, docente.token, datos)).toMatchObject(esperado);
  const sesion = await api.enviar<Sesion>('POST', '/sesiones', 201, docente.token, {
    idCaso: caso.id,
    idEspacio: inicial.id,
    estudiantes: datos.estudiantes,
    inicioPrevisto: fecha(30),
    finPrevisto: fecha(70),
    duracionMaximaMin: 30,
    modoNavegacion: 'FLEXIBLE',
  });
  await api.enviar('PUT', editar, 409, docente.token, {
    ...datos,
    nombre: datos.nombre + ' prohibido',
  });
  expect(await api.enviar('GET', editar, 200, docente.token)).toMatchObject(esperado);
  await api.enviar('PUT', editar, 200, docente.token, { ...datos, estudiantes: [] });
  const lectura = await api.enviar<Sesion & { idEspacio: string }>(
    'GET',
    '/sesiones/' + sesion.id,
    200,
    docente.token,
  );
  expect(lectura.idEspacio).toBe(inicial.id);
  expect(lectura.convocatorias.map((c) => c.idEstudiante).sort()).toEqual(
    [...datos.estudiantes].sort(),
  );
});

test('CP-CA-001/002/003/004/005/007/010/011 · ciclo del borrador, publicación y archivo', async ({
  request,
}) => {
  const api = new Api(request);
  const admin = await api.admin();
  const docente = await api.docente(admin);
  const ajeno = await api.docente(admin, false);
  const datos = datosCaso();
  await api.enviar('POST', '/casos', 403, ajeno.token, datos);
  const { id } = await api.enviar<{ id: string }>('POST', '/casos', 201, docente.token, datos);
  const ruta = '/casos/' + id;
  expect(await api.enviar('GET', ruta, 200, docente.token)).toMatchObject({
    id,
    nombre: datos.nombre,
    estado: 'BORRADOR',
  });
  const incompleto = datosCaso({ nombre: datos.nombre });
  incompleto.escenarios = [];
  incompleto.rubrica.criterios = [];
  expect(await api.enviar('PUT', ruta, 200, docente.token, incompleto)).toMatchObject({
    estado: 'BORRADOR',
    escenarios: [],
  });
  await api.enviar('POST', ruta + '/publicar', 422, docente.token);
  const editado = datosCaso();
  await api.enviar('PUT', ruta, 403, ajeno.token, editado);
  const escenarios = editado.escenarios.map((e) => ({
    ...e,
    preguntas: e.preguntas.map((p) => ({ ...p, opciones: expect.arrayContaining(p.opciones) })),
  }));
  expect(await api.enviar('PUT', ruta, 200, docente.token, editado)).toMatchObject({
    id,
    estado: 'BORRADOR',
    nombre: editado.nombre,
    escenarios,
  });
  expect(await api.enviar('GET', ruta, 200, docente.token)).toMatchObject({ escenarios });
  await api.enviar('POST', ruta + '/publicar', 403, ajeno.token);
  expect(await api.enviar('POST', ruta + '/publicar', 200, docente.token)).toMatchObject({
    estado: 'PUBLICADO',
  });
  await api.enviar('POST', ruta + '/publicar', 409, docente.token);
  await api.enviar('PUT', ruta, 409, docente.token, datos);
  const e = await api.estudiante(docente.token);
  await prepararSesion(api, docente, id, [e], { abrir: false });
  expect(await api.enviar('POST', ruta + '/archivar', 200, docente.token)).toMatchObject({
    estado: 'ARCHIVADO',
  });
  expect(await api.enviar('GET', ruta, 200, docente.token)).toMatchObject({
    id,
    nombre: editado.nombre,
  });
  const a = await espacio(api, docente);
  await api.enviar('POST', '/sesiones', 409, docente.token, {
    idCaso: id,
    idEspacio: a.id,
    estudiantes: [e.id],
    modoNavegacion: 'FLEXIBLE',
    inicioPrevisto: fecha(40),
    finPrevisto: fecha(80),
    duracionMaximaMin: 20,
  });
});

test('CP-CA-006/008/009/012/014 · validación estructural, rúbrica y límites técnicos', async ({
  request,
}) => {
  const api = new Api(request);
  const docente = await api.docente(await api.admin());
  const casos = '/casos';
  const crear = (datos: ReturnType<typeof datosCaso>, estado: number) =>
    api.enviar<{ id: string }>('POST', casos, estado, docente.token, datos);
  for (const cambiar of [
    (d: ReturnType<typeof datosCaso>) => {
      d.rubrica.criterios[0].preguntas = [randomUUID()];
    },
    (d: ReturnType<typeof datosCaso>) => {
      d.escenarios[0].preguntas[1].orden = 1;
    },
  ]) {
    const invalido = datosCaso();
    cambiar(invalido);
    await crear(invalido, 400);
  }
  const incompleto = [
    (d: ReturnType<typeof datosCaso>) => {
      d.escenarios = [];
      d.rubrica.criterios = [];
    },
    (d: ReturnType<typeof datosCaso>) => {
      d.escenarios[0].preguntas[0].opciones = [];
    },
    (d: ReturnType<typeof datosCaso>) => {
      d.rubrica.criterios = [];
    },
    (d: ReturnType<typeof datosCaso>) => {
      d.rubrica.criterios[0].preguntas = [];
    },
    (d: ReturnType<typeof datosCaso>) => {
      d.rubrica.nombre = '';
    },
    (d: ReturnType<typeof datosCaso>) => {
      d.rubrica.criterios[1].nombre = '';
    },
    (d: ReturnType<typeof datosCaso>) => {
      d.rubrica.criterios[1].ponderacion = 0.41;
    },
  ];
  for (const cambiar of incompleto) {
    const datos = datosCaso();
    cambiar(datos);
    const { id } = await crear(datos, 201);
    const ruta = casos + '/' + id;
    const antes = await api.enviar('GET', ruta, 200, docente.token);
    await api.enviar('POST', ruta + '/publicar', 422, docente.token);
    expect(await api.enviar('GET', ruta, 200, docente.token)).toEqual(antes);
  }
  await prepararCaso(api, docente);
  const limites = { ...datosCaso({ nombre: 'n'.repeat(180) }), contexto: 'á'.repeat(16_000) };
  const { id } = await crear(limites, 201);
  expect(await api.enviar('GET', casos + '/' + id, 200, docente.token)).toMatchObject({
    nombre: limites.nombre,
    contexto: limites.contexto,
  });
  await crear({ ...datosCaso(), nombre: 'n'.repeat(181) }, 400);
  await crear({ ...datosCaso(), contexto: 'á'.repeat(16_001) }, 400);
  await crear(datosCaso({ pesos: [0.001, 0.999] }), 400);
});

test('CP-SE-001/002/003/004/009 · programación, duración y transiciones del responsable', async ({
  request,
}) => {
  const api = new Api(request);
  const admin = await api.admin();
  const docente = await api.docente(admin);
  const ajeno = await api.docente(admin);
  const e = await api.estudiante(docente.token);
  const e2 = await api.estudiante(docente.token);
  const caso = await prepararCaso(api, docente);
  const base = {
    idCaso: caso.id,
    idEspacio: (await espacio(api, docente)).id,
    estudiantes: [e.id, e2.id],
    inicioPrevisto: fecha(-1),
    finPrevisto: fecha(30),
    duracionMaximaMin: 30,
    modoNavegacion: 'FLEXIBLE',
  };
  const fichas = await api.enviar<unknown[]>('GET', '/sesiones', 200, docente.token);
  for (const datos of [
    { finPrevisto: fecha(3) },
    { duracionMaximaMin: 31 },
    { duracionMaximaMin: 0 },
    { inicioPrevisto: fecha(45) },
    { estudiantes: [e.id, e.id] },
    { estudiantes: [] },
  ])
    await api.enviar('POST', '/sesiones', 400, docente.token, { ...base, ...datos });
  expect(await api.enviar('GET', '/sesiones', 200, docente.token)).toEqual(fichas);
  const futuro = await prepararSesion(api, docente, caso.id, [e], { abrir: false });
  const ruta = '/sesiones/' + futuro.id;
  await api.enviar('POST', ruta + '/iniciar', 403, ajeno.token);
  await api.enviar('POST', ruta + '/finalizar', 403, ajeno.token);
  const valida = await api.enviar<Sesion>('POST', '/sesiones', 201, docente.token, base);
  expect(valida.convocatorias.map((c) => c.idEstudiante).sort()).toEqual(
    [...base.estudiantes].sort(),
  );
  const editar = '/sesiones/' + valida.id;
  expect(await api.enviar('POST', editar + '/iniciar', 200, docente.token)).toMatchObject({
    estado: 'EN_CURSO',
  });
  await api.enviar('POST', editar + '/iniciar', 409, docente.token);
  expect(await api.enviar('POST', editar + '/finalizar', 200, docente.token)).toMatchObject({
    estado: 'FINALIZADO',
  });
  await api.enviar('POST', editar + '/iniciar', 409, docente.token);
  expect(await api.enviar('GET', editar, 200, docente.token)).toMatchObject({
    estado: 'FINALIZADO',
    idEspacio: base.idEspacio,
    duracionMaximaMin: 30,
  });
});
