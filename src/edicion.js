// Ventana única para corregir o eliminar registros (productos, ventas,
// compras). Siempre pide el motivo y el PIN de autorización, muestra en todo
// momento qué falta para poder guardar y no envía nada hasta que esté
// completo. El servidor vuelve a exigir lo mismo (migración 40).
const MOTIVO_MINIMO = 10;

const CLASE_CAMPO = 'w-full min-h-10 dark:[color-scheme:dark] rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 px-3 py-2 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/30 disabled:opacity-50';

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
  input.className = CLASE_CAMPO;
  if (opciones) opciones.forEach(([v, texto]) => input.add(new Option(texto, v)));
  else if (tipo !== 'textarea') input.type = tipo;
  Object.entries(atributos).forEach(([k, v]) => input.setAttribute(k, v));
  const inicial = String(valor ?? '');
  if (tipo !== 'file') input.value = inicial;
  const label = nodo('label', 'block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1', etiqueta);
  label.htmlFor = input.id;
  el.append(label, input);
  if (ayuda) el.append(nodo('p', 'mt-1 text-[11px] text-slate-500 dark:text-slate-400', ayuda));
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
  const fondo = nodo('div', 'fixed inset-0 z-[70] bg-black/70 flex items-center justify-center p-4');
  fondo.id = 'modal-edicion';
  const caja = nodo('div', 'w-full max-w-2xl max-h-[92vh] flex flex-col rounded-3xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 shadow-2xl');
  caja.setAttribute('role', 'dialog');
  caja.setAttribute('aria-modal', 'true');
  caja.setAttribute('aria-labelledby', 'edicion-titulo');

  const cabecera = nodo('div', 'px-6 pt-5 pb-3 border-b border-slate-200 dark:border-slate-700');
  const h = nodo('h3', 'text-lg font-bold', titulo);
  h.id = 'edicion-titulo';
  cabecera.append(h);
  if (resumen) cabecera.append(nodo('p', 'mt-1 text-sm text-slate-600 dark:text-slate-300', resumen));

  const contenido = nodo('div', 'px-6 py-4 space-y-4 overflow-y-auto');
  if (cuerpo) contenido.append(cuerpo);

  const motivo = campo({ etiqueta: 'Motivo del cambio (queda en el Kardex)', tipo: 'textarea', rows: 2, maxlength: 300, placeholder: cuerpo ? 'Ej. Se digitó mal la cantidad de la factura' : 'Ej. Ya no se trabaja este producto' });
  const pin = campo({ etiqueta: 'PIN de autorización', tipo: 'password', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 12 });
  motivo.input.id = 'edicion-motivo';
  pin.input.id = 'edicion-pin';
  motivo.el.querySelector('label').htmlFor = 'edicion-motivo';
  pin.el.querySelector('label').htmlFor = 'edicion-pin';
  motivo.input.classList.add('placeholder:text-slate-500', 'dark:placeholder:text-slate-400');
  motivo.el.classList.add('sm:col-span-2');
  const autorizacion = nodo('div', `grid grid-cols-1 sm:grid-cols-3 gap-4 ${cuerpo ? 'pt-4 border-t border-slate-200 dark:border-slate-700' : ''}`);
  autorizacion.append(motivo.el, pin.el);
  contenido.append(autorizacion);

  const pie = nodo('div', 'px-6 pt-3 pb-5 border-t border-slate-200 dark:border-slate-700 space-y-3');
  const aviso = nodo('div', 'text-sm');
  aviso.id = 'edicion-falta';
  aviso.setAttribute('aria-live', 'polite');
  const botones = nodo('div', 'flex justify-end gap-3');
  const btnCancelar = nodo('button', 'min-h-10 px-4 rounded-xl text-sm font-bold border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition', 'Cancelar');
  const btnGuardar = nodo('button', `min-h-10 px-5 rounded-xl text-sm font-bold text-white transition ${peligro ? 'bg-rose-700 hover:bg-rose-800' : 'bg-emerald-700 hover:bg-emerald-800'} aria-disabled:opacity-60`, textoGuardar);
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
      aviso.append(nodo('p', 'font-bold text-rose-700 dark:text-rose-300', `⚠️ ${errorServidor}`));
    } else if (falta.length > 0) {
      aviso.append(nodo('p', 'font-bold text-amber-800 dark:text-amber-300', 'Para guardar falta:'));
      const ul = nodo('ul', 'list-disc pl-5 text-amber-800 dark:text-amber-300');
      falta.forEach((f) => ul.append(nodo('li', '', f.texto)));
      aviso.append(ul);
    } else {
      aviso.append(nodo('p', 'font-bold text-emerald-700 dark:text-emerald-400', '✓ Todo listo para guardar'));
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
  const el = nodo('label', 'flex items-start gap-3 rounded-xl border border-rose-300 dark:border-rose-800 px-4 py-3 text-sm font-bold text-rose-800 dark:text-rose-300 cursor-pointer');
  const input = nodo('input', 'mt-0.5 w-4 h-4 shrink-0');
  input.type = 'checkbox';
  input.id = 'edicion-anular';
  el.append(input, nodo('span', '', texto));
  return { el, input };
}

function escapar(texto) {
  return String(texto ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

window.Edicion = { abrir, campo, numero, rejilla, casilla, nodo, escapar };
