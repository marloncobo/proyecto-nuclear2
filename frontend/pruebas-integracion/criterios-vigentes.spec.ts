import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect, test } from '../pruebas/soporte/sin-tutorial-automatico';
import {
  Api,
  datosCaso,
  espacio,
  fecha,
  iniciar,
  nuevoCorreo,
  operar,
  prepararCaso,
  prepararSesion,
  responder,
  type Cuenta,
  type Sesion,
} from './soporte';

async function ingresar(page: Page, cuenta: Cuenta) {
  await page.goto('/ingreso');
  await page.getByLabel('Correo institucional').fill(cuenta.correo);
  await page.getByLabel('Contraseña', { exact: true }).fill(cuenta.clave);
  await page.getByRole('button', { name: 'Entrar a mi espacio' }).click();
}

test('CP-ID-007, CP-ID-008 y CP-ID-017 · permisos individuales y límites de cada rol', async ({
  request,
}) => {
  const api = new Api(request);
  const admin = await api.admin();
  const titular = await api.docente(admin, false);
  const otro = await api.docente(admin, false);
  const estudiante = await api.estudiante(admin);
  const permiso = (id: string) => '/identidad/usuarios/' + id + '/creacion-casos';
  await api.enviar('PUT', permiso(otro.id), 403, titular.token, { habilitado: true });
  await api.enviar('PUT', permiso(estudiante.id), 400, admin, { habilitado: true });
  await api.enviar('POST', '/casos', 403, estudiante.token, datosCaso());
  expect(
    await api.enviar('PUT', permiso(titular.id), 200, admin, { habilitado: true }),
  ).toMatchObject({ id: titular.id, puedeCrearCasos: true });
  const caso = await api.enviar<{ id: string }>('POST', '/casos', 201, titular.token, datosCaso());
  await api.enviar('POST', '/casos', 403, otro.token, datosCaso());
  await api.enviar('PUT', permiso(titular.id), 200, admin, { habilitado: false });
  await api.enviar('POST', '/casos', 403, titular.token, datosCaso());
  expect(await api.enviar('GET', '/casos/' + caso.id, 200, titular.token)).toMatchObject({
    id: caso.id,
    estado: 'BORRADOR',
  });
});

test('CP-ID-012 y CP-ID-013 · primer acceso y alta protegida con autorización vigente', async ({
  request,
}) => {
  const api = new Api(request);
  const admin = await api.admin();
  const pendiente = await api.estudiante(admin, false);
  await api.enviar('GET', '/estudiante/actividades', 403, pendiente.token);
  expect(
    await api.enviar('PUT', '/identidad/clave-inicial', 409, pendiente.token, {
      clave: pendiente.clave,
    }),
  ).toMatchObject({ codigo: 'CONFIRMAR_CLAVE_INICIAL' });
  await api.enviar('PUT', '/identidad/clave-inicial', 204, pendiente.token, {
    clave: pendiente.clave,
    conservarClaveInicial: true,
  });
  await api.enviar('GET', '/estudiante/actividades', 401, pendiente.token);
  const tokenActual = (await api.ingresar(pendiente.correo, pendiente.clave)).token;
  expect(await api.enviar('GET', '/estudiante/actividades', 200, tokenActual)).toEqual([]);

  const datos = {
    nombre: 'Docente ficticio protegido',
    correo: nuevoCorreo('protegido'),
    clave: pendiente.clave,
  };
  await api.enviar('POST', '/identidad/docentes', 401, undefined, datos);
  const buscar = '/identidad/usuarios?busqueda=' + encodeURIComponent(datos.correo);
  expect(await api.enviar('GET', buscar, 200, admin)).toEqual([]);
  const usuario = await api.enviar<{ id: string }>(
    'POST',
    '/identidad/docentes',
    201,
    admin,
    datos,
  );
  expect(await api.enviar('GET', buscar, 200, admin)).toEqual([
    expect.objectContaining({ id: usuario.id, correo: datos.correo }),
  ]);
});

test('CP-ID-014, CP-ID-015, CP-ID-016 y CP-PA-002 · identidad y acceso por convocatoria', async ({
  request,
}) => {
  const api = new Api(request);
  const docente = await api.docente(await api.admin());
  const [primera, segunda, ajena] = await Promise.all(
    Array.from({ length: 3 }, () => api.estudiante(docente.token)),
  );
  const caso = await prepararCaso(api, docente);
  const sesion = await prepararSesion(api, docente, caso.id, [primera, segunda]);
  const otra = await prepararSesion(api, docente, caso.id, [segunda]);
  const codigo = (cuenta: Cuenta) =>
    sesion.convocatorias.find((c) => c.idEstudiante === cuenta.id)!.codigoAcceso;
  for (const [cuenta, clave] of [
    [primera, codigo(primera)],
    [primera, codigo(segunda)],
    [primera, randomUUID()],
    [ajena, codigo(primera)],
  ] as const) {
    expect(clave).toBeTruthy();
    await api.enviar('POST', '/identidad/ingreso', 401, undefined, {
      correo: cuenta.correo,
      clave,
    });
  }
  const inicio = '/estudiante/actividades/' + sesion.id;
  const reporte = '/reportes/sesiones/' + sesion.id;
  const previo = await api.enviar<unknown[]>('GET', reporte, 200, docente.token);
  expect(previo).toHaveLength(2);
  expect(previo).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ idEstudiante: primera.id, idIntento: null }),
      expect.objectContaining({ idEstudiante: segunda.id, idIntento: null }),
    ]),
  );
  expect(await api.enviar('GET', '/estudiante/actividades', 200, ajena.token)).toEqual([]);
  expect(await api.enviar('GET', inicio, 200, primera.token)).toMatchObject({ intento: null });
  await api.enviar('GET', inicio, 403, ajena.token);
  await api.enviar('POST', inicio + '/iniciar', 403, ajena.token);
  await api.enviar('POST', '/estudiante/actividades/' + otra.id + '/iniciar', 403, primera.token);
  expect(await api.enviar('GET', reporte, 200, docente.token)).toEqual(previo);
  await api.enviar('POST', '/sesiones/' + sesion.id + '/finalizar', 200, docente.token);
  await api.enviar('POST', inicio + '/iniciar', 403, primera.token);
  const final = await api.enviar<Array<{ idIntento: string | null }>>(
    'GET',
    reporte,
    200,
    docente.token,
  );
  expect(final.map((x) => x.idIntento)).toEqual([null, null]);
});

test('CP-CA-013 · diagnóstico de las reglas de publicación que usa Psicoapp', async ({
  request,
}) => {
  const api = new Api(request);
  const docente = await api.docente(await api.admin());
  const estudiante = await api.estudiante(docente.token);
  const clase = await espacio(api, docente, [estudiante]);
  type Borrador = ReturnType<typeof datosCaso>;
  const variantes: Array<[string, string, (b: Borrador) => void]> = [
    [
      'ORDEN_NO_CONSECUTIVO',
      'escenarios[0].orden',
      (b) => {
        b.escenarios[0].orden = 2;
      },
    ],
    [
      'TEXTO_REQUERIDO',
      '.justificacion',
      (b) => {
        b.escenarios[0].preguntas[0].opciones[0].justificacion = '';
      },
    ],
    [
      'CORRECCION_INCOMPLETA',
      '.opciones',
      (b) => {
        b.escenarios[0].preguntas[0].opciones[0].esCorrecta = false;
      },
    ],
    [
      'PONDERACIONES_INVALIDAS',
      'rubrica.criterios',
      (b) => {
        b.rubrica.criterios[1].ponderacion = 0.41;
      },
    ],
  ];
  for (const [codigo, campo, modificar] of variantes) {
    const borrador = datosCaso();
    modificar(borrador);
    const { id } = await api.enviar<{ id: string }>('POST', '/casos', 201, docente.token, borrador);
    const problema = await api.enviar<{ errores: Array<{ codigo: string; ruta: string }> }>(
      'POST',
      '/casos/' + id + '/publicar',
      422,
      docente.token,
    );
    expect(problema.errores).toContainEqual(
      expect.objectContaining({ codigo, ruta: expect.stringContaining(campo) }),
    );
    expect(await api.enviar('GET', '/casos/' + id, 200, docente.token)).toMatchObject({
      estado: 'BORRADOR',
    });
    await api.enviar('POST', '/sesiones', 409, docente.token, {
      idCaso: id,
      idEspacio: clase.id,
      estudiantes: [estudiante.id],
      modoNavegacion: 'FLEXIBLE',
      inicioPrevisto: fecha(10),
      finPrevisto: fecha(50),
      duracionMaximaMin: 30,
    });
  }
  const control = await prepararCaso(api, docente);
  expect(
    (await prepararSesion(api, docente, control.id, [estudiante], { abrir: false })).estado,
  ).toBe('SIN_INICIAR');
});

test('CP-SE-003 y CP-SE-009 · máximo de cuarenta minutos e intervalo suficiente', async ({
  request,
}) => {
  const api = new Api(request);
  const docente = await api.docente(await api.admin());
  const alumno = await api.estudiante(docente.token);
  const clase = await espacio(api, docente, [alumno]);
  const caso = await api.enviar<{ id: string }>('POST', '/casos', 201, docente.token, {
    ...datosCaso(),
    tiempoEstimadoMin: 40,
  });
  await api.enviar('POST', '/casos/' + caso.id + '/publicar', 200, docente.token);
  const datos = {
    idCaso: caso.id,
    idEspacio: clase.id,
    estudiantes: [alumno.id],
    modoNavegacion: 'FLEXIBLE',
    inicioPrevisto: fecha(10).replace('.000Z', 'Z'),
    finPrevisto: fecha(50),
    duracionMaximaMin: 40,
  };
  const inicio = Date.parse(datos.inicioPrevisto);
  const finJusto = (minutos: number) =>
    new Date(inicio + minutos * 60_000).toISOString().replace('.000Z', 'Z');
  for (const variante of [
    { duracionMaximaMin: 41, finPrevisto: finJusto(60) },
    { duracionMaximaMin: 0 },
    { duracionMaximaMin: 30, finPrevisto: finJusto(29) },
  ]) {
    await api.enviar('POST', '/sesiones', 400, docente.token, { ...datos, ...variante });
  }
  expect(await api.enviar('GET', '/sesiones', 200, docente.token)).toEqual([]);
  for (const minutos of [40, 30]) {
    const finPrevisto = finJusto(minutos);
    const sesion = await api.enviar<Sesion>('POST', '/sesiones', 201, docente.token, {
      ...datos,
      finPrevisto,
      duracionMaximaMin: minutos,
    });
    expect(await api.enviar('GET', '/sesiones/' + sesion.id, 200, docente.token)).toMatchObject({
      inicioPrevisto: datos.inicioPrevisto,
      finPrevisto,
      duracionMaximaMin: minutos,
      convocatorias: [expect.objectContaining({ idEstudiante: alumno.id })],
    });
  }
});

test('CP-PA-011 · reanudar en otra pestaña con la misma respuesta y el mismo plazo', async ({
  request,
  page,
}) => {
  const api = new Api(request);
  const docente = await api.docente(await api.admin());
  const estudiante = await api.estudiante(docente.token);
  const caso = await prepararCaso(api, docente);
  const sesion = await prepararSesion(api, docente, caso.id, [estudiante]);
  const intento = await iniciar(api, estudiante, sesion);
  const pregunta = caso.preguntas[0];
  await responder(api, estudiante, intento, pregunta.id, pregunta.opciones[0].id);
  await ingresar(page, estudiante);
  await page.getByRole('button', { name: 'Continuar actividad', exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Escuchar antes de intervenir' })).toBeChecked();
  await page.evaluate(() => localStorage.setItem('psicoapp.tutorial.oculto', '1'));
  const otra = await page.context().newPage();
  await page.close();
  await ingresar(otra, estudiante);
  await otra.getByRole('button', { name: 'Continuar actividad', exact: true }).click();
  await expect(otra.getByRole('radio', { name: 'Escuchar antes de intervenir' })).toBeChecked();
  const lectura = await api.enviar<typeof intento>(
    'GET',
    '/participaciones/' + intento.id,
    200,
    estudiante.token,
  );
  expect(lectura).toMatchObject({
    id: intento.id,
    preguntaActual: pregunta.id,
    respuestas: { [pregunta.id]: pregunta.opciones[0].id },
  });
  expect(Date.parse(lectura.limite)).toBe(Date.parse(intento.limite));
});

test('CP-PA-013, CP-RE-001 y CP-RE-008 · autorizar y consultar el historial desde Resultados', async ({
  request,
  page,
}) => {
  const api = new Api(request);
  const docente = await api.docente(await api.admin());
  const [primero, segundo] = await Promise.all([
    api.estudiante(docente.token),
    api.estudiante(docente.token),
  ]);
  const caso = await prepararCaso(api, docente);
  const sesion = await prepararSesion(api, docente, caso.id, [primero, segundo]);
  const intento = await iniciar(api, primero, sesion);
  const [pregunta] = caso.preguntas;
  await responder(api, primero, intento, pregunta.id, pregunta.opciones[0].id);
  await operar(api, primero, intento, 'finalizar');
  await ingresar(page, docente);
  await page.getByRole('button', { name: 'Resultados', exact: true }).click();
  await page.getByLabel('Sesión para exportar').selectOption(sesion.id);
  await page.getByRole('button', { name: 'Preparar reporte' }).click();
  const buscar = page.getByLabel('Buscar estudiante');
  await buscar.fill(primero.correo);
  await expect(page.locator('.fila-reporte-sesion')).toHaveCount(1);
  await page.getByRole('button', { name: /Ver resultados de/ }).click();
  await expect(page.getByRole('heading', { name: /Recorrido académico/ })).toBeVisible();
  const tarjeta = page.locator('.intento-reporte');
  await expect(tarjeta).toHaveCount(1);
  await expect(tarjeta.getByText('Considera otras perspectivas.', { exact: true })).toBeVisible();
  await expect(tarjeta.locator('.nota-calificacion')).toContainText('3 Calificación');

  await page.getByRole('button', { name: /Autorizar reintento para/ }).click();
  await expect(page.getByText(/Reintento autorizado para/)).toBeVisible();
  const reintento = await iniciar(api, primero, sesion);
  expect(reintento.id).not.toBe(intento.id);
  await responder(api, primero, reintento, pregunta.id, pregunta.opciones[1].id);
  await operar(api, primero, reintento, 'finalizar');
  const cargar = page.getByRole('button', { name: 'Preparar reporte' });
  await cargar.click();
  await expect(
    page.locator('.fila-reporte-sesion').filter({ hasText: primero.correo }),
  ).toHaveCount(2);
  await buscar.fill(primero.correo);
  await expect(page.locator('.fila-reporte-sesion')).toHaveCount(2);
  await page
    .getByRole('button', { name: /Ver resultados de/ })
    .first()
    .click();
  await expect(tarjeta).toHaveCount(2);
  await expect(tarjeta.getByText('Considera otras perspectivas.', { exact: true })).toBeVisible();
  await expect(tarjeta.getByText('Limita el diálogo.', { exact: true })).toBeVisible();
  expect(
    (await tarjeta.locator('.nota-calificacion').allTextContents()).map((x) => x.trim()).sort(),
  ).toEqual(['0 Calificación', '3 Calificación']);
  await buscar.fill(segundo.correo);
  await expect(page.locator('.fila-reporte-sesion')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /Ver resultados de/ })).toHaveCount(0);
});

test('CP-EV-005 · el navegador muestra la retroalimentación únicamente al titular tras entregar', async ({
  request,
  page,
}) => {
  const api = new Api(request);
  const docente = await api.docente(await api.admin());
  const [titular, otra] = await Promise.all([
    api.estudiante(docente.token),
    api.estudiante(docente.token),
  ]);
  const caso = await prepararCaso(api, docente);
  const sesion = await prepararSesion(api, docente, caso.id, [titular, otra]);
  const intento = await iniciar(api, titular, sesion);
  const [primera, segunda] = caso.preguntas;
  await responder(api, titular, intento, primera.id, primera.opciones[0].id);
  await operar(api, titular, intento, 'avanzar');
  await responder(api, titular, intento, segunda.id, segunda.opciones[1].id);
  await ingresar(page, titular);
  const resultados = page.getByRole('button', { name: 'Mis resultados', exact: true });
  await resultados.click();
  await expect(page.getByText('Aún no tienes intentos finalizados.')).toBeVisible();
  await operar(api, titular, intento, 'finalizar');
  await page.reload();
  await resultados.click();
  await page.getByRole('button', { name: 'Ver retroalimentación' }).click();
  await expect(page.getByRole('heading', { name: caso.datos.nombre })).toBeVisible();
  await expect(page.locator('.detalle-resultado').getByText('3', { exact: true })).toBeVisible();
  await expect(
    page.getByText('Considera otras perspectivas.', { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText(/Respuesta por mejorar/)).toBeVisible();
  const otraPestana = await page.context().newPage();
  await otraPestana.addInitScript(() => localStorage.setItem('psicoapp.tutorial.oculto', '1'));
  await ingresar(otraPestana, otra);
  await otraPestana.getByRole('button', { name: 'Mis resultados', exact: true }).click();
  await expect(otraPestana.getByText('Aún no tienes intentos finalizados.')).toBeVisible();
});

test('CP-ID-003 · datos inválidos de alta docente y ausencia de registros parciales', async ({
  request,
}) => {
  const api = new Api(request);
  const admin = await api.admin();
  const datos = { nombre: 'Docente de prueba', clave: 'Contraseña ficticia de prueba' };
  const variantes = [
    { nombre: '' },
    { nombre: 'A'.repeat(121) },
    { correo: 'sin-correo' },
    { clave: 'corta' },
    { clave: 'ñ'.repeat(40) },
  ];
  for (const variante of variantes) {
    const correo = nuevoCorreo('invalido');
    await api.enviar('POST', '/identidad/docentes', 400, admin, { ...datos, correo, ...variante });
    expect(
      await api.enviar(
        'GET',
        '/identidad/usuarios?busqueda=' + encodeURIComponent(correo),
        200,
        admin,
      ),
    ).toEqual([]);
  }
});

test('CP-CA-002, CP-CA-003 y CP-CA-006 · borradores incompletos, actores y edición sin cambios parciales', async ({
  request,
}) => {
  const api = new Api(request);
  const admin = await api.admin();
  const docente = await api.docente(admin);
  const limitado = await api.docente(admin, false);
  const estudiante = await api.estudiante(admin);
  const inicial = await api.enviar('GET', '/casos', 200, docente.token);
  for (const token of [admin, limitado.token, estudiante.token]) {
    await api.enviar('POST', '/casos', 403, token, datosCaso());
  }
  expect(await api.enviar('GET', '/casos', 200, docente.token)).toEqual(inicial);
  const sinEscenarios = { ...datosCaso(), escenarios: [], rubrica: null };
  const borrador = await api.enviar<{ id: string }>(
    'POST',
    '/casos',
    201,
    docente.token,
    sinEscenarios,
  );
  const ruta = '/casos/' + borrador.id;
  const antes = await api.enviar('GET', ruta, 200, docente.token);
  await api.enviar('POST', ruta + '/publicar', 422, docente.token);
  expect(await api.enviar('GET', ruta, 200, docente.token)).toEqual(antes);
  const clase = await espacio(api, docente, [estudiante]);
  await api.enviar('POST', '/sesiones', 409, docente.token, {
    idCaso: borrador.id,
    idEspacio: clase.id,
    modoNavegacion: 'FLEXIBLE',
    inicioPrevisto: fecha(10),
    finPrevisto: fecha(50),
    duracionMaximaMin: 30,
    estudiantes: [estudiante.id],
  });

  const original = datosCaso();
  const registro = await api.enviar<{ id: string }>('POST', '/casos', 201, docente.token, original);
  const editar = '/casos/' + registro.id;
  const guardado = await api.enviar('GET', editar, 200, docente.token);
  for (const cambiar of [
    (d: typeof original) => {
      d.escenarios[0].preguntas[1].id = d.escenarios[0].preguntas[0].id;
    },
    (d: typeof original) => {
      d.escenarios[0].preguntas[1].orden = 1;
    },
    (d: typeof original) => {
      d.escenarios[0].preguntas[0].orden = 0;
    },
    (d: typeof original) => {
      d.rubrica.criterios[0].preguntas = [randomUUID()];
    },
  ]) {
    const copia = structuredClone(original);
    cambiar(copia);
    await api.enviar('PUT', editar, 400, docente.token, copia);
    expect(await api.enviar('GET', editar, 200, docente.token)).toEqual(guardado);
  }
});

test('CP-CA-008 y CP-CA-009 · ocho borradores no publicables y diagnóstico del campo', async ({
  request,
}) => {
  const api = new Api(request);
  const docente = await api.docente(await api.admin());
  const estudiante = await api.estudiante(docente.token);
  const clase = await espacio(api, docente, [estudiante]);
  type Datos = ReturnType<typeof datosCaso>;
  const variantes: Array<[string, (d: Datos) => unknown]> = [
    ['contexto', (d) => ({ ...d, contexto: '' })],
    [
      '.preguntas',
      (d) => ({ ...d, escenarios: [{ ...d.escenarios[0], preguntas: [] }], rubrica: null }),
    ],
    [
      '.opciones',
      (d) => {
        d.escenarios[0].preguntas[0].opciones.forEach((o) => (o.esCorrecta = false));
        return d;
      },
    ],
    [
      '.opciones',
      (d) => {
        d.escenarios[0].preguntas[0].opciones.forEach((o) => (o.esCorrecta = true));
        return d;
      },
    ],
    [
      '.justificacion',
      (d) => {
        d.escenarios[0].preguntas[0].opciones[0].justificacion = '';
        return d;
      },
    ],
    ['rubrica', (d) => ({ ...d, rubrica: null })],
    [
      'rubrica.criterios',
      (d) => {
        d.rubrica.criterios[0].ponderacion = 0.4;
        d.rubrica.criterios[1].ponderacion = 0.5;
        return d;
      },
    ],
    [
      '.preguntas[1]',
      (d) => {
        d.rubrica.criterios = [{ ...d.rubrica.criterios[0], ponderacion: 1 }];
        return d;
      },
    ],
  ];
  for (const [campo, variante] of variantes) {
    const { id } = await api.enviar<{ id: string }>(
      'POST',
      '/casos',
      201,
      docente.token,
      variante(datosCaso()),
    );
    const ruta = '/casos/' + id;
    const inicial = await api.enviar('GET', ruta, 200, docente.token);
    expect(inicial).toMatchObject({ estado: 'BORRADOR' });
    const problema = await api.enviar<{ errores: Array<{ ruta: string }> }>(
      'POST',
      ruta + '/publicar',
      422,
      docente.token,
    );
    expect(problema.errores).toContainEqual(
      expect.objectContaining({ ruta: expect.stringContaining(campo) }),
    );
    expect(await api.enviar('GET', ruta, 200, docente.token)).toEqual(inicial);
    await api.enviar('POST', '/sesiones', 409, docente.token, {
      idCaso: id,
      idEspacio: clase.id,
      modoNavegacion: 'FLEXIBLE',
      inicioPrevisto: fecha(10),
      finPrevisto: fecha(50),
      duracionMaximaMin: 30,
      estudiantes: [estudiante.id],
    });
  }
});

test('CP-ID-023 · edición autorizada y conservación de los perfiles rechazados', async ({
  request,
}) => {
  const api = new Api(request);
  const admin = await api.admin();
  const docente = await api.docente(admin);
  const estudiante = await api.estudiante(docente.token);
  const otro = await api.docente(admin, false);
  const base = '/identidad/usuarios/';
  const titular = await api.enviar<{ id: string; correo: string }>(
    'GET',
    '/identidad/yo',
    200,
    admin,
  );
  await api.enviar('PUT', base + otro.id + '/rol', 200, admin, { rol: 'ADMINISTRADOR' });
  const previa = await api.enviar('GET', base + otro.id, 200, admin);
  await api.enviar('PUT', base + otro.id, 403, admin, {
    nombre: 'Cambio rechazado',
    correo: otro.correo,
  });
  expect(await api.enviar('GET', base + otro.id, 200, admin)).toEqual(previa);
  const estudiantes = '/identidad/estudiantes/' + estudiante.id;
  const cambio = { nombre: 'Estudiante corregido', correo: nuevoCorreo('corregido') };
  expect(await api.enviar('PUT', estudiantes, 200, docente.token, cambio)).toMatchObject(cambio);
  const cambioAdmin = { ...cambio, nombre: 'Estudiante revisado por administrador' };
  await api.enviar('PUT', base + estudiante.id, 200, admin, cambioAdmin);
  await api.enviar('PUT', estudiantes, 400, docente.token, {
    ...cambio,
    correo: 'ficticio@example.invalid',
  });
  expect(await api.enviar('GET', base + estudiante.id, 200, admin)).toMatchObject(cambioAdmin);
  const docenteCorregido = { nombre: 'Docente corregido', correo: nuevoCorreo('docente-editado') };
  await api.enviar('PUT', '/identidad/docentes/' + docente.id, 200, admin, docenteCorregido);
  expect(await api.enviar('GET', base + docente.id, 200, admin)).toMatchObject(docenteCorregido);
  const datosPropios = { correo: titular.correo, nombre: 'Administrador de ensayo' };
  expect(await api.enviar('PUT', base + titular.id, 200, admin, datosPropios)).toMatchObject(
    datosPropios,
  );
});

test('CP-SE-002 · seis programaciones inválidas no crean sesiones', async ({ request }) => {
  const api = new Api(request);
  const docente = await api.docente(await api.admin());
  const estudiante = await api.estudiante(docente.token);
  const caso = await prepararCaso(api, docente);
  const borrador = await api.enviar<{ id: string }>(
    'POST',
    '/casos',
    201,
    docente.token,
    datosCaso(),
  );
  const clase = await espacio(api, docente, [estudiante]);
  const datos = {
    idCaso: caso.id,
    idEspacio: clase.id,
    estudiantes: [estudiante.id],
    modoNavegacion: 'FLEXIBLE',
    inicioPrevisto: fecha(10),
    finPrevisto: fecha(50),
    duracionMaximaMin: 30,
  };
  for (const [esperado, cambio] of [
    [409, { idCaso: borrador.id }],
    [404, { idEspacio: randomUUID() }],
    [400, { estudiantes: [] }],
    [400, { estudiantes: [estudiante.id, estudiante.id] }],
    [403, { estudiantes: [docente.id] }],
    [400, { finPrevisto: fecha(5) }],
  ] as const) {
    await api.enviar('POST', '/sesiones', esperado, docente.token, { ...datos, ...cambio });
  }
  expect(await api.enviar('GET', '/sesiones', 200, docente.token)).toEqual([]);
});

test('CP-EV-007 · repetición secuencial y simultánea sobre intentos distintos', async ({
  request,
}) => {
  const api = new Api(request);
  const docente = await api.docente(await api.admin());
  const [primero, segundo] = await Promise.all([
    api.estudiante(docente.token),
    api.estudiante(docente.token),
  ]);
  const caso = await prepararCaso(api, docente);
  const sesion = await prepararSesion(api, docente, caso.id, [primero, segundo]);
  for (const [e, concurrente] of [
    [primero, false],
    [segundo, true],
  ] as const) {
    const intento = await iniciar(api, e, sesion);
    const [pregunta] = caso.preguntas;
    await responder(api, e, intento, pregunta.id, pregunta.opciones[0].id);
    await operar(api, e, intento, 'finalizar');
    const ruta = '/evaluaciones/' + intento.id;
    const inicial = await api.enviar('GET', ruta, 200, e.token);
    expect(inicial).toMatchObject({
      idIntento: intento.id,
      resultado: {
        calificacion: 3,
        detalles: expect.arrayContaining([
          expect.objectContaining({ contestada: false, puntos: 0 }),
        ]),
      },
    });
    const calcular = () => api.enviar('POST', ruta, 201, e.token);
    const relecturas = concurrente
      ? await Promise.all([calcular(), calcular()])
      : [await calcular(), await calcular()];
    expect(relecturas).toEqual([inicial, inicial]);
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
  }
});
