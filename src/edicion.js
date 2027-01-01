// Ventana única para corregir o eliminar registros (productos, ventas,
// compras). Siempre pide el motivo y el PIN de autorización, muestra en todo
// momento qué falta para poder guardar y no envía nada hasta que esté
// completo. El servidor vuelve a exigir lo mismo (migración 40).
const MOTIVO_MINIMO = 10;

let siguienteId = 0;

function nodo(etiqueta, clase, texto) {
  const el = document.createElement(etiqueta);
  if (clase) el.className = clase;
  if (texto !== undefined) el.textContent = texto;
  return el;
}

// Campo con etiqueta. cambio() dice si ya no tiene el valor inicial.
function campo({ etiqueta, tipo = 'text', valor = '', opciones, ayuda, ...atributos }) {
  const el = nodo('div', 'relative');
  const input = document.createElement(opciones ? 'select' : tipo === 'textarea' ? 'textarea' : 'input');
  input.id = `edicion-campo-${siguienteId++}`;
  input.className = 'input';
  if (opciones) opciones.forEach(([v, texto]) => input.add(new Option(texto, v)));
  else if (tipo !== 'textarea') input.type = tipo;
  Object.entries(atributos).forEach(([k, v]) => input.setAttribute(k, v));
  const inicial = String(valor ?? '');
  if (tipo !== 'file') input.value = inicial;
  const label = nodo('label', 'label', etiqueta);
  label.htmlFor = input.id;
  el.append(label, input);
  if (ayuda) el.append(nodo('p', 'hint', ayuda));
  return { el, input, cambio: () => (tipo === 'file' ? input.files.length > 0 : input.value.trim() !== inicial.trim()) };
}

// Número escrito en un campo, o null si está vacío o no es válido.
function numero(input) {
  const n = input.value.trim() === '' ? NaN : Number(input.value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

// opciones:
//   titulo, resumen   textos de la ventana
//   cuerpo            elemento con los campos a editar (opcional)
//   faltantes()       [{ texto, campo }] que impiden guardar (opcional)
//   guardar({ pin, motivo })  devuelve { error } de Supabase
//   alGuardar()       se llama al terminar bien
//   textoGuardar, peligro     aspecto del botón principal
function abrir({ titulo, resumen, cuerpo, faltantes = () => [], guardar, alGuardar, textoGuardar = 'Guardar cambios', peligro = false }) {
  const focoAnterior = document.activeElement;
  const fondo = nodo('div', 'modal !z-[70]');
  fondo.id = 'modal-edicion';
  const caja = nodo('div', 'modal-box max-w-2xl');
  caja.setAttribute('role', 'dialog');
  caja.setAttribute('aria-modal', 'true');
  caja.setAttribute('aria-labelledby', 'edicion-titulo');

  const cabecera = nodo('div', 'flex-none border-b border-line px-5 py-3.5');
  const h = nodo('h2', 'modal-title', titulo);
  h.id = 'edicion-titulo';
  cabecera.append(h);
  if (resumen) cabecera.append(nodo('p', 'mt-1 text-ink-2', resumen));

  const contenido = nodo('div', 'modal-body');
  if (cuerpo) contenido.append(cuerpo);

  const motivo = campo({ etiqueta: 'Motivo del cambio (queda en el Kardex)', tipo: 'textarea', rows: 2, maxlength: 300, placeholder: cuerpo ? 'Ej. Se digitó mal la cantidad de la factura' : 'Ej. Ya no se trabaja este producto' });
  const pin = campo({ etiqueta: 'PIN de autorización', tipo: 'password', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 12 });
  motivo.input.id = 'edicion-motivo';
  pin.input.id = 'edicion-pin';
  motivo.el.querySelector('label').htmlFor = 'edicion-motivo';
  pin.el.querySelector('label').htmlFor = 'edicion-pin';
  motivo.el.classList.add('sm:col-span-2');
  const autorizacion = nodo('div', `grid grid-cols-1 sm:grid-cols-3 gap-4 ${cuerpo ? 'border-t border-line pt-4' : ''}`);
  autorizacion.append(motivo.el, pin.el);
  contenido.append(autorizacion);

  const pie = nodo('div', 'flex flex-none flex-wrap items-end justify-between gap-3 border-t border-line px-5 py-3');
  const aviso = nodo('div', 'min-w-0 flex-1 basis-60');
  aviso.id = 'edicion-falta';
  aviso.setAttribute('aria-live', 'polite');
  const botones = nodo('div', 'ml-auto flex gap-2');
  const btnCancelar = nodo('button', 'btn btn-secondary', 'Cancelar');
  const btnGuardar = nodo('button', `btn ${peligro ? 'btn-danger' : 'btn-primary'}`, textoGuardar);
  btnCancelar.type = btnGuardar.type = 'button';
  btnCancelar.id = 'edicion-cancelar';
  btnGuardar.id = 'edicion-guardar';
  btnGuardar.setAttribute('aria-describedby', aviso.id);
  botones.append(btnCancelar, btnGuardar);
  pie.append(aviso, botones);
  caja.append(cabecera, contenido, pie);
  fondo.append(caja);

  let guardando = false;
  let errorServidor = '';

  function loQueFalta() {
    const letras = motivo.input.value.trim().length;
    return [
      ...faltantes(),
      ...(letras < MOTIVO_MINIMO ? [{ texto: letras === 0 ? `Escribir el motivo (mínimo ${MOTIVO_MINIMO} letras)` : `Explicar mejor el motivo (faltan ${MOTIVO_MINIMO - letras} letras)`, campo: motivo.input }] : []),
      ...(pin.input.value.trim() ? [] : [{ texto: 'Escribir el PIN de autorización', campo: pin.input }]),
      ...(navigator.onLine ? [] : [{ texto: 'Tener conexión a internet' }]),
    ];
  }

  function pintar() {
    const falta = loQueFalta();
    btnGuardar.setAttribute('aria-disabled', String(falta.length > 0 || guardando));
    aviso.replaceChildren();
    if (errorServidor) {
      aviso.append(nodo('p', 'font-medium text-danger', errorServidor));
    } else if (falta.length > 0) {
      aviso.append(nodo('p', 'font-medium', 'Para guardar falta:'));
      const ul = nodo('ul', 'list-disc pl-5 text-ink-2');
      falta.forEach((f) => ul.append(nodo('li', '', f.texto)));
      aviso.append(ul);
    } else {
      aviso.append(nodo('p', 'font-medium text-ok', 'Todo listo para guardar'));
    }
  }

  function cerrar() {
    document.removeEventListener('keydown', teclas, true);
    window.removeEventListener('online', pintar);
    window.removeEventListener('offline', pintar);
    fondo.remove();
    focoAnterior?.focus?.();
  }

  // En captura: Escape y Tab son de esta ventana, no de la que está debajo.
  function teclas(e) {
    if (e.key === 'Escape') {
      if (e.target.getAttribute?.('aria-expanded') === 'true') return; // cierra solo la lista abierta
      e.stopPropagation();
      if (!guardando) cerrar();
    } else if (e.key === 'Tab') {
      const campos = [...caja.querySelectorAll('input, select, textarea, button')].filter((c) => !c.disabled && c.offsetParent);
      const extremo = e.shiftKey ? campos[0] : campos.at(-1);
      if (document.activeElement === extremo || !caja.contains(document.activeElement)) {
        e.preventDefault();
        (e.shiftKey ? campos.at(-1) : campos[0]).focus();
      }
    }
  }

  async function enviar() {
    if (guardando) return;
    const falta = loQueFalta();
    if (falta.length > 0) {
      errorServidor = '';
      pintar();
      falta.find((f) => f.campo)?.campo.focus();
      return;
    }
    guardando = true;
    errorServidor = '';
    btnGuardar.textContent = 'Guardando...';
    btnCancelar.disabled = true;
    pintar();
    let error = null;
    try {
      ({ error } = await guardar({ pin: pin.input.value.trim(), motivo: motivo.input.value.trim() }));
    } catch (e) {
      error = e;
    }
    guardando = false;
    btnGuardar.textContent = textoGuardar;
    btnCancelar.disabled = false;
    if (!error) {
      cerrar();
      await alGuardar?.();
      return;
    }
    console.error('No se guardó la edición:', error);
    errorServidor = error.code === 'PGRST202'
      ? 'Falta aplicar la migración 40 en Supabase para poder editar.'
      : (error.message || String(error));
    if (/PIN/.test(errorServidor)) {
      pin.input.value = '';
      pin.input.focus();
    }
    pintar();
  }

  const alEscribir = () => { errorServidor = ''; pintar(); };
  caja.addEventListener('input', alEscribir);
  caja.addEventListener('change', alEscribir);
  pin.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); enviar(); } });
  btnGuardar.addEventListener('click', enviar);
  btnCancelar.addEventListener('click', cerrar);
  document.addEventListener('keydown', teclas, true);
  window.addEventListener('online', pintar);
  window.addEventListener('offline', pintar);

  document.body.append(fondo);
  pintar();
  (cuerpo?.querySelector('input, select, textarea') || motivo.input).focus();
  return { pintar, cerrar };
}

// Rejilla de campos para el cuerpo de la ventana.
function rejilla(...elementos) {
  const el = nodo('div', 'grid grid-cols-1 sm:grid-cols-2 gap-4');
  el.append(...elementos);
  return el;
}

// Casilla "anular todo", para ventas y compras.
function casilla(texto) {
  const el = nodo('label', 'flex cursor-pointer items-start gap-3 rounded border border-danger/40 px-3.5 py-2.5 font-medium text-danger');
  const input = nodo('input', 'mt-0.5 h-4 w-4 flex-none');
  input.type = 'checkbox';
  input.id = 'edicion-anular';
  el.append(input, nodo('span', '', texto));
  return { el, input };
}

function escapar(texto) {
  return String(texto ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

window.Edicion = { abrir, campo, numero, rejilla, casilla, nodo, escapar };
