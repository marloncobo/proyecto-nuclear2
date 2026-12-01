import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  Api,
  consultar,
  datosCaso,
  espacio,
  fecha,
  iniciar,
  nuevoCorreo,
  operar,
  prepararCaso,
  prepararSesion,
  responder,
  type Intento,
  type Sesion,
} from './soporte';

test('CP-ID-017 CP-ID-024 · permiso individual efectivo y revocación sin borrar el borrador', async ({
  request,
}) => {
  const api = new Api(request);
  const admin = await api.admin();
  const [docente, otro] = await Promise.all([api.docente(admin, false), api.docente(admin, false)]);
  const estudiante = await api.estudiante(docente.token);
  const permisoEstudiantil = '/identidad/usuarios/' + estudiante.id + '/creacion-casos';
  await api.enviar('PUT', permisoEstudiantil, 400, admin, { habilitado: true });
  await api.enviar('POST', '/casos', 403, estudiante.token, datosCaso());
  const permiso = '/identidad/usuarios/' + docente.id + '/creacion-casos';
  await api.enviar('POST', '/casos', 403, docente.token, datosCaso());
  await api.enviar('PUT', permiso, 403, otro.token, { habilitado: true });
  await api.enviar('PUT', permiso, 200, admin, { habilitado: true });
  const titular = (await api.ingresar(docente.correo, docente.clave)).token;
  const caso = await api.enviar<{ id: string }>('POST', '/casos', 201, titular, datosCaso());
  await api.enviar('POST', '/casos', 403, otro.token, datosCaso());
  await api.enviar('PUT', permiso, 200, admin, { habilitado: false });
  const revocado = (await api.ingresar(docente.correo, docente.clave)).token;
  await api.enviar('POST', '/casos', 403, revocado, datosCaso());
  expect(await api.enviar('GET', '/casos/' + caso.id, 200, revocado)).toMatchObject({
    estado: 'BORRADOR',
  });
});

test('CP-ID-010/016/021/022 · contratos vigentes de alta, códigos y solicitud de recuperación', async ({
  request,
}) => {
  const api = new Api(request);
  const admin = await api.admin();
  const docente = await api.docente(admin);
  const estudiante = await api.estudiante(docente.token);
  const { id } = await api.estudiante(docente.token);
  await api.enviar('PUT', '/identidad/usuarios/' + id + '/estado', 200, admin, { activo: false });
  const inactive = await api.enviar<{ correo: string }>(
    'GET',
    '/identidad/usuarios/' + id,
    200,
    admin,
  );
  const alta = '/identidad/estudiantes';
  const datos = { correo: estudiante.correo.toUpperCase(), nombre: 'Dato de prueba' };
  await api.enviar('POST', alta, 400, docente.token, {
    ...datos,
    correo: nuevoCorreo('sin-clave'),
  });
  await api.enviar('POST', alta, 409, docente.token, { ...datos, clave: estudiante.clave });
  expect(
    await api.enviar(
      'GET',
      '/identidad/estudiantes?correo=' + encodeURIComponent(estudiante.correo),
      200,
      docente.token,
    ),
  ).toMatchObject({ id: estudiante.id });
  const caso = await prepararCaso(api, docente);
  const sesion = await prepararSesion(api, docente, caso.id, [estudiante]);
  const codigo = sesion.convocatorias[0].codigoAcceso;
  expect(codigo).toMatch(/^[a-f0-9]{32}$/);
  for (const clave of [codigo, randomUUID().replaceAll('-', '')]) {
    await api.enviar('POST', '/identidad/ingreso', 401, undefined, {
      correo: estudiante.correo,
      clave,
    });
  }
  const solicitudes = [];
  for (const correo of [estudiante.correo, inactive.correo, nuevoCorreo('desconocido')]) {
    solicitudes.push(
      await api.enviar('POST', '/identidad/recuperacion', 202, undefined, { correo }),
    );
  }
  expect(solicitudes).toEqual([solicitudes[0], solicitudes[0], solicitudes[0]]);
});

test('CP-SE-005/007/008 CP-NO-003/007 · apertura anticipada vigente, códigos y cambios de convocados', async ({
  request,
}) => {
  const api = new Api(request);
  const admin = await api.admin();
  const docente = await api.docente(admin);
  const ajeno = await api.docente(admin);
  const [primero, retirado, agregado] = await Promise.all(
    Array.from({ length: 3 }, () => api.estudiante(docente.token)),
  );
  const caso = await prepararCaso(api, docente);
  const sesion = await prepararSesion(api, docente, caso.id, [primero, retirado], { abrir: false });
  const otra = await prepararSesion(api, docente, caso.id, [primero], { abrir: false });
  const codigos = [...sesion.convocatorias, ...otra.convocatorias].map((c) => c.codigoAcceso);
  expect(new Set(codigos).size).toBe(3);
  for (const codigo of codigos) expect(codigo).toMatch(/^[a-f0-9]{32}$/);
  const ruta = '/sesiones/' + sesion.id;
  await api.enviar('POST', ruta + '/iniciar', 403, ajeno.token);
  test.info().annotations.push({
    type: 'plan-v1.3',
    description:
      'CP-SE-005 permite apertura anticipada con confirmación en el producto; la ficha histórica espera rechazo.',
  });
  expect(await api.enviar('POST', ruta + '/iniciar', 200, docente.token)).toMatchObject({
    estado: 'EN_CURSO',
  });
  await api.enviar('POST', ruta + '/iniciar', 409, docente.token);
  const cambios = { agregar: [agregado.id], retirar: [retirado.id] };
  await api.enviar('PUT', ruta + '/convocados', 403, ajeno.token, cambios);
  await api.enviar('PUT', ruta + '/convocados', 200, docente.token, cambios);
  await api.enviar(
    'POST',
    '/estudiante/actividades/' + sesion.id + '/iniciar',
    403,
    retirado.token,
  );
  expect((await iniciar(api, agregado, sesion)).estado).toBe('EN_PROGRESO');
  await api.enviar('PUT', ruta + '/convocados', 200, docente.token, {
    agregar: [retirado.id],
    retirar: [],
  });
  const detalle = await api.enviar<Sesion>('GET', ruta, 200, docente.token);
  expect(detalle.convocatorias).toHaveLength(3);
  for (const item of detalle.convocatorias) {
    expect(item.codigoAcceso ?? null).toBeNull();
    expect(item).not.toHaveProperty('resumenCodigo');
  }
  expect((await iniciar(api, retirado, sesion)).estado).toBe('EN_PROGRESO');
});

test('CP-PA-003 CP-PA-017 CP-SE-006 CP-EV-004 · el servidor cierra la sesión al alcanzar la hora prevista', async ({
  request,
}) => {
  test.setTimeout(115_000);
  const api = new Api(request);
  const docente = await api.docente(await api.admin());
  const [e, tarde] = await Promise.all([
    api.estudiante(docente.token),
    api.estudiante(docente.token),
  ]);
  const caso = await prepararCaso(api, docente);
  const clase = await espacio(api, docente, [e, tarde]);
  const fin = new Date(Date.now() + 12_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const sesion = await api.enviar<Sesion>('POST', '/sesiones', 201, docente.token, {
    idCaso: caso.id,
    idEspacio: clase.id,
    estudiantes: [e.id, tarde.id],
    modoNavegacion: 'FLEXIBLE',
    inicioPrevisto: fecha(-20),
    finPrevisto: fin,
    duracionMaximaMin: 15,
  });
  const ruta = '/sesiones/' + sesion.id;
  await api.enviar('POST', ruta + '/iniciar', 200, docente.token);
  const intento = await iniciar(api, e, sesion);
  expect(Date.parse(intento.limite)).toBe(Date.parse(fin));
  const [p1, p2] = caso.preguntas;
  await responder(api, e, intento, p1.id, p1.opciones[0].id);
  expect(await consultar(api, e, intento)).toMatchObject({ estado: 'EN_PROGRESO' });
  await expect
    .poll(async () => (await api.enviar<Sesion>('GET', ruta, 200, docente.token)).estado, {
      timeout: 94_000,
      intervals: [500, 1_000],
    })
    .toBe('FINALIZADO');
  await operar(api, e, intento, 'reanudar', 403);
  await responder(api, e, intento, p2.id, p2.opciones[0].id, 403);
  await api.enviar('POST', '/estudiante/actividades/' + sesion.id + '/iniciar', 403, tarde.token);
  expect((await consultar(api, e, intento)).estado).not.toBe('EN_PROGRESO');
  expect(await api.enviar('GET', '/estudiante/resultados', 200, e.token)).toEqual([
    expect.objectContaining({ idIntento: intento.id, calificacion: 3 }),
  ]);
  const reporte = await api.enviar('GET', '/reportes/sesiones/' + sesion.id, 200, docente.token);
  expect(reporte).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ idEstudiante: e.id, idIntento: intento.id, calificacion: 3 }),
      expect.objectContaining({
        idEstudiante: tarde.id,
        idIntento: null,
        estado: 'AUSENTE',
        calificacion: 0,
      }),
    ]),
  );
});

test('CP-PA-010/012 CP-NO-004 · expira el intento y aparece el aviso mientras la sesión sigue abierta', async ({
  request,
}) => {
  test.setTimeout(150_000);
  const api = new Api(request);
  const docente = await api.docente(await api.admin());
  const e = await api.estudiante(docente.token);
  const caso = await prepararCaso(api, docente);
  const clase = await espacio(api, docente, [e]);
  const sesion = await api.enviar<Sesion>('POST', '/sesiones', 201, docente.token, {
    idCaso: caso.id,
    idEspacio: clase.id,
    estudiantes: [e.id],
    modoNavegacion: 'FLEXIBLE',
    inicioPrevisto: fecha(-1),
    finPrevisto: fecha(10),
    duracionMaximaMin: 1,
  });
  const ruta = '/sesiones/' + sesion.id;
  await api.enviar('POST', ruta + '/iniciar', 200, docente.token);
  const intento = await iniciar(api, e, sesion);
  expect(Date.parse(intento.limite) - Date.parse(intento.inicio)).toBe(60_000);
  const [p1, p2] = caso.preguntas;
  await responder(api, e, intento, p1.id, p1.opciones[0].id);
  expect(await consultar(api, e, intento)).toMatchObject({ estado: 'EN_PROGRESO' });
  await expect
    .poll(async () => (await consultar(api, e, intento)).estado, {
      timeout: 130_000,
      intervals: [1_000],
    })
    .toBe('VENCIDO');
  expect(await api.enviar('GET', ruta, 200, docente.token)).toMatchObject({ estado: 'EN_CURSO' });
  await operar(api, e, intento, 'reanudar', 409);
  await responder(api, e, intento, p2.id, p2.opciones[0].id, 409);
  expect(await consultar(api, e, intento)).toMatchObject({
    estado: 'VENCIDO',
    respuestas: { [p1.id]: p1.opciones[0].id },
  });
  expect(await api.enviar('GET', '/estudiante/resultados', 200, e.token)).toEqual([
    expect.objectContaining({ idIntento: intento.id, calificacion: 3 }),
  ]);
  await expect
    .poll(
      async () => {
        const avisos = await api.enviar<Array<{ idIntento: string; tipo: string }>>(
          'GET',
          '/notificaciones',
          200,
          e.token,
        );
        return avisos.filter((a) => a.idIntento === intento.id && a.tipo === 'RESULTADO').length;
      },
      { timeout: 35_000 },
    )
    .toBe(1);
});

test('CP-EV-002 · datos de cálculo enviados por el cliente no alteran la nota ni los pesos', async ({
  request,
}) => {
  const api = new Api(request);
  const docente = await api.docente(await api.admin());
  const e = await api.estudiante(docente.token);
  const caso = await prepararCaso(api, docente);
  const ajeno = await prepararCaso(api, docente);
  const sesion = await prepararSesion(api, docente, caso.id, [e]);
  const intento: Intento = await iniciar(api, e, sesion);
  const p = caso.preguntas[0];
  await responder(api, e, intento, p.id, p.opciones[0].id);
  await operar(api, e, intento, 'finalizar');
  const ruta = '/evaluaciones/' + intento.id;
  const antes = await api.enviar('GET', ruta, 200, e.token);
  expect(antes).toMatchObject({ resultado: { calificacion: 3 } });
  for (const datos of [
    { calificacion: 6 },
    { ponderaciones: [0.9, 0.1] },
    { idCriterio: ajeno.datos.rubrica.criterios[0].id },
  ]) {
    expect(await api.enviar('POST', ruta, 201, e.token, datos)).toEqual(antes);
  }
  await api.enviar('PUT', '/casos/' + caso.id, 403, e.token, {
    ...caso.datos,
    rubrica: { ...caso.datos.rubrica, criterios: ajeno.datos.rubrica.criterios },
  });
  const detalle = await api.enviar<{
    rubrica: { criterios: Array<{ id: string; ponderacion: number; preguntas: string[] }> };
  }>('GET', '/casos/' + caso.id, 200, docente.token);
  expect(detalle.rubrica.criterios).toHaveLength(caso.datos.rubrica.criterios.length);
  for (const { id, ponderacion, preguntas } of caso.datos.rubrica.criterios) {
    expect(detalle.rubrica.criterios).toContainEqual(
      expect.objectContaining({ id, ponderacion, preguntas }),
    );
  }
  expect(await api.enviar('GET', ruta, 200, e.token)).toEqual(antes);
});
