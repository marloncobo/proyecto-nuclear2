import { expect, test } from '@playwright/test';
import { Api, nuevoCorreo } from './soporte';

test('CP-ID-001/002/003/004 · alta docente, duplicados, datos inválidos y roles', async ({
  request,
}) => {
  const api = new Api(request);
  const admin = await api.admin();
  const docente = await api.docente(admin, false);
  const alta = '/identidad/docentes';
  const datos = {
    nombre: 'Profesora de ensayo',
    correo: nuevoCorreo('alta'),
    clave: docente.clave,
  };
  const { id } = await api.enviar<{ id: string }>('POST', alta, 201, admin, datos);
  const token = (await api.ingresar(datos.correo, datos.clave)).token;
  expect(await api.enviar('GET', '/identidad/yo', 200, token)).toMatchObject({
    id,
    rol: 'DOCENTE',
  });
  expect(await api.enviar('GET', '/identidad/usuarios/' + id, 200, admin)).toMatchObject({
    activo: true,
  });
  await api.enviar('POST', alta, 409, admin, { ...datos, correo: datos.correo.toUpperCase() });
  for (const invalido of [
    { nombre: '' },
    { nombre: 'x'.repeat(151) },
    { correo: '' },
    { correo: 'sin-dominio' },
    { clave: '' },
  ]) {
    await api.enviar('POST', alta, 400, admin, {
      ...datos,
      correo: nuevoCorreo('invalido'),
      ...invalido,
    });
  }
  const negado = nuevoCorreo('negado');
  await api.enviar('POST', alta, 403, docente.token, { ...datos, correo: negado });
  const listar = (correo: string) =>
    api.enviar<unknown[]>(
      'GET',
      '/identidad/usuarios?busqueda=' + encodeURIComponent(correo),
      200,
      admin,
    );
  expect(await listar(datos.correo)).toEqual([
    expect.objectContaining({ id, correo: datos.correo }),
  ]);
  expect(await listar(negado)).toEqual([]);
});

test('CP-ID-005/006/009 · cambio reversible de rol, rol propio protegido e ingreso', async ({
  request,
}) => {
  const api = new Api(request);
  const admin = await api.admin();
  const docente = await api.docente(admin, false);
  const adminActual = await api.enviar<{ id: string }>('GET', '/identidad/yo', 200, admin);
  await api.enviar('PUT', '/identidad/usuarios/' + adminActual.id + '/rol', 409, admin, {
    rol: 'DOCENTE',
  });
  const ruta = '/identidad/usuarios/' + docente.id + '/rol';
  for (const rol of ['ADMINISTRADOR', 'DOCENTE']) {
    expect(await api.enviar('PUT', ruta, 200, admin, { rol })).toMatchObject({
      id: docente.id,
      correo: docente.correo,
      rol,
    });
    const token = (await api.ingresar(docente.correo, docente.clave)).token;
    const identidad = await api.enviar('GET', '/identidad/yo', 200, token);
    expect(identidad).toMatchObject({
      id: docente.id,
      correo: docente.correo,
      rol,
      puedeCrearCasos: expect.any(Boolean),
    });
    expect(identidad).not.toHaveProperty('clave');
    expect(identidad).not.toHaveProperty('hashClave');
  }
  await api.enviar('POST', '/identidad/ingreso', 401, undefined, {
    correo: docente.correo,
    clave: 'incorrecta',
  });
  await api.enviar('GET', '/identidad/yo', 401);
  await api.enviar('POST', '/identidad/ingreso', 401, undefined, {
    correo: nuevoCorreo('inexistente'),
    clave: docente.clave,
  });
  expect(await api.enviar('GET', '/identidad/yo', 200, admin)).toMatchObject({
    id: adminActual.id,
    rol: 'ADMINISTRADOR',
  });
});

test('CP-ID-011/018/019/020/023 · cuentas estudiantiles, primer acceso, contraseña y edición', async ({
  request,
}) => {
  const api = new Api(request);
  const admin = await api.admin();
  const docente = await api.docente(admin, false);
  for (const correo of [docente.correo, 'no-institucional@example.invalid']) {
    await api.enviar(
      'POST',
      '/identidad/estudiantes',
      correo === docente.correo ? 409 : 400,
      docente.token,
      { correo, nombre: 'Alta rechazada', clave: docente.clave },
    );
  }
  const e = await api.estudiante(admin, false);
  const otro = await api.estudiante(docente.token);
  await api.enviar('GET', '/estudiante/actividades', 403, e.token);
  const datos = { correo: e.correo.toUpperCase(), clave: e.clave, nombre: 'Estudiante duplicado' };
  await api.enviar('POST', '/identidad/estudiantes', 409, docente.token, datos);
  const alternativa = e.clave + 'personal';
  await api.enviar('PUT', '/identidad/clave-inicial', 204, e.token, { clave: alternativa });
  await api.enviar('GET', '/estudiante/actividades', 401, e.token);
  const acceso = (await api.ingresar(e.correo, alternativa)).token;
  expect(await api.enviar('GET', '/estudiante/actividades', 200, acceso)).toEqual([]);
  await api.enviar('PUT', '/identidad/yo/clave', 400, acceso, {
    actual: 'incorrecta',
    nueva: alternativa + '2',
  });
  await api.enviar('PUT', '/identidad/yo/clave', 204, acceso, {
    actual: alternativa,
    nueva: alternativa + '2',
  });
  await api.enviar('POST', '/identidad/ingreso', 401, undefined, {
    correo: e.correo,
    clave: alternativa,
  });
  await api.ingresar(e.correo, alternativa + '2');
  const editar = '/identidad/estudiantes/' + otro.id;
  const cambio = { nombre: 'Estudiante actualizado', correo: nuevoCorreo('actualizado') };
  expect(await api.enviar('PUT', editar, 200, docente.token, cambio)).toMatchObject({
    ...cambio,
    id: otro.id,
  });
  await api.enviar('PUT', editar, 400, docente.token, {
    ...cambio,
    correo: 'externo@example.invalid',
  });
  expect(await api.enviar('GET', '/identidad/usuarios/' + otro.id, 200, admin)).toMatchObject({
    ...cambio,
    id: otro.id,
  });
});
