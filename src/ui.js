// Interfaz compartida por todas las pantallas: tema, iconos, navegación,
// avisos y comportamiento de las ventanas. Solo presentación: aquí no se
// consulta ni se modifica ningún dato. Ver DESIGN.md.
//
// Se carga en <head>, sin defer, para aplicar el tema antes de pintar. La
// navegación se dibuja con UI.navegacion() al inicio de <body>, de modo que
// #btn-logout y los demás elementos ya existen cuando corre cada página.
(function () {
  // Claro si el usuario no ha elegido.
  function aplicarTema(oscuro) {
    document.documentElement.classList.toggle('dark', oscuro);
    // Con la barra de título oculta, los botones de la ventana toman el color
    // del encabezado que tienen al lado; si no, el de la navegación.
    const [claro, noche] = !sinBarra.matches || /cajero-/.test(location.pathname) ? ['#0f2d1d', '#0c1b12']
      : /(^\/|index\.html)$/.test(location.pathname) ? ['#f4f6f2', '#111512']
      : ['#ffffff', '#191e1a'];
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', oscuro ? noche : claro);
  }
  const sinBarra = window.matchMedia('(display-mode: window-controls-overlay)');
  sinBarra.addEventListener('change', () => aplicarTema(document.documentElement.classList.contains('dark')));
  aplicarTema(localStorage.getItem('theme') === 'dark');

  // Menú lateral contraído: se recuerda en cada equipo.
  document.documentElement.classList.toggle('rail-mini', localStorage.getItem('menu') === 'contraido');

  function pintarBotonMenu() {
    const boton = document.getElementById('menu-toggle');
    if (!boton) return;
    const mini = document.documentElement.classList.contains('rail-mini');
    const texto = mini ? 'Fijar menú' : 'Contraer menú';
    boton.innerHTML = `${icono('panel')}<span>${texto}</span>`;
    boton.title = texto;
  }

  function alternarMenu() {
    const mini = document.documentElement.classList.toggle('rail-mini');
    localStorage.setItem('menu', mini ? 'contraido' : 'fijo');
    // Al contraerlo el ratón sigue encima: no volver a abrirlo hasta que salga.
    const rail = document.getElementById('main-sidebar');
    rail.classList.toggle('is-quieto', mini);
    rail.addEventListener('mouseleave', () => rail.classList.remove('is-quieto'), { once: true });
    pintarBotonMenu();
  }

  function alternarTema() {
    const oscuro = !document.documentElement.classList.contains('dark');
    localStorage.setItem('theme', oscuro ? 'dark' : 'light');
    aplicarTema(oscuro);
    pintarBotonTema();
  }

  // Trazos de 24x24, mismo grosor (.icon en input.css).
  const TRAZOS = {
    panel: '<path d="M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM9 4v16"/>',
    inicio: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>',
    resumen: '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>',
    caja: '<path d="M3 9h18l-1.5 11h-15zM8 9l3-6M16 9l-3-6M10 13v3M14 13v3"/>',
    producto: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9"/>',
    kardex: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
    compra: '<path d="M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17.5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"/>',
    clientes: '<path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-1.5A4.5 4.5 0 0 1 6.5 15h5a4.5 4.5 0 0 1 4.5 4.5V21M16 3.5a4 4 0 0 1 0 7M22 21v-1.5a4.5 4.5 0 0 0-3.5-4.4"/>',
    persona: '<path d="M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 21v-1.5A4.5 4.5 0 0 1 9.5 15h5a4.5 4.5 0 0 1 4.5 4.5V21"/>',
    factura: '<path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2zM9 8h6M9 12h6"/>',
    empleados: '<path d="M4 5h16v14H4zM9 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 16c.4-1.6 1.5-2.3 3-2.300s2.6.7 3 2.300M15 10h2.500M15 14h2.5"/>',
    cierre: '<path d="M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4M12 15v2"/>',
    salir: '<path d="M9 4H5v16h4M15 8l4 4-4 4M19 12H9"/>',
    sol: '<path d="M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.400M17.6 17.6 19 19M5 19l1.4-1.400M17.6 6.4 19 5"/>',
    luna: '<path d="M20 14.500A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.500z"/>',
    buscar: '<path d="M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM20 20l-4.8-4.8"/>',
    mas: '<path d="M12 5v14M5 12h14"/>',
    menos: '<path d="M5 12h14"/>',
    cerrar: '<path d="M6 6l12 12M18 6 6 18"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    puntos: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>',
    editar: '<path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>',
    eliminar: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"/>',
    ver: '<path d="M2 12s3.5-6.5 10-6.500S22 12 22 12s-3.5 6.5-10 6.500S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"/>',
    ocultar: '<path d="M3 3l18 18M10 5.700A9.7 9.7 0 0 1 12 5.500c6.5 0 10 6.5 10 6.500a17 17 0 0 1-3.3 4M6.5 7.300A16.5 16.5 0 0 0 2 12s3.5 6.5 10 6.500a9.6 9.6 0 0 0 4.5-1.100M9.9 9.900a3 3 0 0 0 4.2 4.2"/>',
    descuento: '<path d="M3 12V4h8l10 10-8 8zM7.5 8.500h.01"/>',
    presentaciones: '<path d="m12 3 9 5-9 5-9-5zM3 12.500l9 5 9-5M3 16.500l9 5 9-5"/>',
    traslado: '<path d="M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4"/>',
    historial: '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6L3.5 8.500M3.5 4v4.500H8M12 8v4.500l3 1.5"/>',
    efectivo: '<path d="M2 6h20v12H2zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM5.5 9.500h.01M18.5 14.500h.01"/>',
    banco: '<path d="M3 9l9-6 9 6zM5 9v9M10 9v9M14 9v9M19 9v9M3 21h18M4 18h16"/>',
    credito: '<path d="M2 5h20v14H2zM2 10h20M6 15h4"/>',
    alerta: '<path d="M12 3.5 2 20.500h20zM12 10v4.500M12 17.500h.01"/>',
    listo: '<path d="M4.5 12.500l5 5 10-11"/>',
    info: '<path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01"/>',
    imprimir: '<path d="M7 9V3h10v6M7 18H4V9h16v9h-3M7 14h10v7H7z"/>',
    finca: '<path d="M3 21V10l6-4 6 4v11M15 12h6v9H3M7 21v-5h4v5"/>',
    imagen: '<path d="M4 4h16v16H4zM4 16l4.5-4.5 4 4L15 13l5 5M15.5 9h.01"/>',
    reloj: '<path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2"/>',
    volver: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  };
  const icono = (nombre, clase = '') => `<svg class="icon ${clase}" viewBox="0 0 24 24" aria-hidden="true">${TRAZOS[nombre] || ''}</svg>`;

  function esc(texto) {
    return String(texto ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const dinero = (n) => `Q${(Number(n) || 0).toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const cantidad = (n) => (Number(n) || 0).toLocaleString('es-GT', { maximumFractionDigits: 3 });

  // Filas para el cuerpo de una tabla mientras carga, sin datos o con error.
  const filasCarga = (columnas, filas = 5) => Array.from({ length: filas }, (_, f) =>
    `<tr aria-hidden="true">${Array.from({ length: columnas }, (_, c) => `<td><span class="skeleton" style="width:${[70, 85, 55, 65][(f + c) % 4]}%"></span></td>`).join('')}</tr>`).join('');
  const vacio = (titulo, detalle = '', nombreIcono = 'info') =>
    `<div class="empty">${icono(nombreIcono)}<strong>${esc(titulo)}</strong>${detalle ? `<span class="mt-0.5">${esc(detalle)}</span>` : ''}</div>`;
  const filaVacia = (columnas, titulo, detalle, nombreIcono) => `<tr><td colspan="${columnas}">${vacio(titulo, detalle, nombreIcono)}</td></tr>`;
  const filaError = (columnas, mensaje) => filaVacia(columnas, 'No se pudo cargar la información', mensaje, 'alerta');

  // ---------- Navegación ----------
  const SECCIONES = [
    ['Operación', [['admin', 'Resumen', 'resumen'], ['pos', 'Punto de venta', 'caja'], ['cierre', 'Cierre de caja', 'cierre']]],
    ['Existencias', [['inventario', 'Inventario', 'producto'], ['kardex', 'Kardex', 'kardex'], ['compras', 'Compras y proveedores', 'compra']]],
    ['Cuentas', [['clientes', 'Clientes y créditos', 'clientes'], ['facturacion', 'Facturación', 'factura']]],
    ['Administración', [['empleados', 'Empleados', 'empleados']]],
  ];
  const SECCIONES_CAJERO = [['cajero-home', 'Inicio', 'inicio'], ['cajero-pos', 'Nueva venta', 'caja'], ['cajero-clientes', 'Clientes', 'clientes'], ['cajero-cierre', 'Cierre de caja', 'cierre']];
  const enlace = (clase, actual) => ([pagina, texto, ic]) =>
    `<a href="${pagina}.html" class="${clase}"${pagina === actual ? ' aria-current="page"' : ''} title="${texto}">${icono(ic)}<span>${texto}</span></a>`;
  const BOTON_TEMA = '<button type="button" id="theme-toggle" class="CLASE"></button>';
  const LOGO = '<img src="./assets/icons/icon-192.png" alt="" width="30" height="30" class="rounded">';

  function pintarBotonTema() {
    const boton = document.getElementById('theme-toggle');
    if (!boton) return;
    const oscuro = document.documentElement.classList.contains('dark');
    const texto = oscuro ? 'Usar tema claro' : 'Usar tema oscuro';
    boton.innerHTML = `${icono(oscuro ? 'sol' : 'luna')}<span class="${boton.dataset.corto ? 'sr-only' : ''}">${texto}</span>`;
    boton.title = texto;
  }

  // Menú lateral de administración.
  function navegacion(actual) {
    document.currentScript.insertAdjacentHTML('beforebegin', `
      <a href="#contenido" class="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[90] focus:rounded focus:bg-surface focus:px-3 focus:py-2">Ir al contenido</a>
      <div class="rail-veil no-print" data-cerrar-menu></div>
      <aside class="rail no-print" id="main-sidebar">
        <div class="rail-brand">${LOGO}<span class="text-lg font-semibold">Campo Alto</span></div>
        <nav class="rail-nav" aria-label="Secciones">
          ${SECCIONES.map(([titulo, paginas]) => `<div class="rail-group"><p class="rail-title">${titulo}</p>${paginas.map(enlace('rail-link', actual)).join('')}</div>`).join('')}
        </nav>
        <div class="rail-foot">
          <button type="button" id="menu-toggle" class="rail-link max-lg:hidden"></button>
          ${BOTON_TEMA.replace('CLASE', 'rail-link')}
          <button type="button" id="btn-logout" class="rail-link">${icono('salir')}<span>Cerrar sesión</span></button>
        </div>
      </aside>`);
    alMontar();
  }

  // Barra superior del cajero. Conserva #cajero-email.
  function navegacionCajero(actual, extra = '') {
    document.currentScript.insertAdjacentHTML('beforebegin', `
      <header class="topbar no-print">
        <a href="cajero-home.html" class="flex flex-none items-center gap-2.5 text-white">${LOGO}<span class="hidden text-lg font-semibold xl:inline">Campo Alto</span></a>
        <nav class="flex min-w-0 flex-1 gap-1 overflow-x-auto" aria-label="Secciones">
          ${SECCIONES_CAJERO.map(enlace('topbar-link', actual)).join('').replaceAll('<span>', '<span class="hidden md:inline">')}
        </nav>
        ${extra}
        <span id="cajero-email" class="hidden max-w-40 truncate text-sm lg:block">Cargando...</span>
        ${BOTON_TEMA.replace('CLASE', 'topbar-link px-2.5" data-corto="1')}
        ${actual === 'cajero-home' ? `<button type="button" id="btn-logout" class="topbar-link">${icono('salir')}<span class="hidden sm:inline">Cerrar sesión</span></button>` : ''}
      </header>`);
    alMontar();
  }

  function alMontar() {
    pintarBotonTema();
    pintarBotonMenu();
    document.getElementById('menu-toggle')?.addEventListener('click', alternarMenu);
    document.getElementById('theme-toggle')?.addEventListener('click', alternarTema);
  }

  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-abrir-menu]')) document.body.classList.add('rail-open');
    else if (e.target.closest('[data-cerrar-menu]')) document.body.classList.remove('rail-open');
  });

  // Estado de conexión, igual en los dos puntos de venta.
  function pintarConexion(el) {
    if (!el) return;
    el.className = `badge ${navigator.onLine ? 'badge-ok' : 'badge-warn'}`;
    el.innerHTML = navigator.onLine ? 'En línea' : `${icono('alerta', '!h-3.5 !w-3.5')} Sin conexión`;
  }

  // ---------- Avisos ----------
  function aviso(mensaje, tipo = 'success') {
    let caja = document.getElementById('toast-container');
    if (!caja) {
      caja = document.createElement('div');
      caja.id = 'toast-container';
      document.body.append(caja);
    }
    caja.className = 'toasts no-print';
    caja.setAttribute('role', 'status');
    const toast = document.createElement('div');
    toast.className = `toast is-off ${tipo === 'success' ? '' : 'toast-error'}`;
    toast.innerHTML = `${icono(tipo === 'success' ? 'listo' : 'alerta')}<span>${esc(mensaje)}</span>`;
    caja.append(toast);
    requestAnimationFrame(() => toast.classList.remove('is-off'));
    setTimeout(() => {
      toast.classList.add('is-off');
      setTimeout(() => toast.remove(), 250);
    }, tipo === 'success' ? 4000 : 8000);
  }

  // Pregunta antes de una acción delicada. Devuelve una promesa de sí o no.
  function confirmar({ titulo, detalle, aceptar = 'Confirmar' }) {
    return new Promise((responder) => {
      const fondo = document.createElement('div');
      fondo.className = 'modal';
      fondo.innerHTML = `<div class="modal-box max-w-md" role="alertdialog" aria-modal="true" aria-labelledby="confirmar-titulo" aria-describedby="confirmar-detalle">
        <div class="modal-body"><h2 class="modal-title" id="confirmar-titulo">${esc(titulo)}</h2><p class="!mt-1.5 text-ink-2" id="confirmar-detalle">${esc(detalle)}</p></div>
        <div class="modal-foot"><button type="button" class="btn btn-secondary" data-cerrar>Cancelar</button><button type="button" class="btn btn-primary" data-si>${esc(aceptar)}</button></div></div>`;
      const antes = document.activeElement;
      const fin = (valor) => {
        document.removeEventListener('keydown', escape, true);
        fondo.remove();
        antes?.focus?.();
        responder(valor);
      };
      // En captura: Escape responde esta pregunta, no cierra lo de abajo.
      const escape = (e) => { if (e.key === 'Escape') { e.stopPropagation(); fin(false); } };
      document.addEventListener('keydown', escape, true);
      fondo.addEventListener('click', (e) => {
        if (e.target.closest('[data-si]')) fin(true);
        else if (e.target === fondo || e.target.closest('[data-cerrar]')) fin(false);
      });
      document.body.append(fondo);
      fondo.querySelector('[data-si]').focus();
    });
  }

  // ---------- Ventanas ----------
  // Las páginas abren y cierran con la clase `hidden`. Aquí se agrega lo que
  // es igual en todas: foco inicial, foco de regreso, Tab dentro de la
  // ventana y Escape.
  const visible = (m) => !m.classList.contains('hidden');
  const abiertas = () => [...document.querySelectorAll('.modal')].filter((m) => m.id !== 'modal-edicion' && visible(m));
  const enfocables = (m) => [...m.querySelectorAll('input:not([type=hidden]), select, textarea, button, a[href]')].filter((c) => !c.disabled && c.offsetParent);

  function vigilar(modal) {
    let antes = null;
    let estaba = visible(modal);
    new MutationObserver(() => {
      const ahora = visible(modal);
      if (ahora === estaba) return;
      estaba = ahora;
      if (ahora) {
        antes = document.activeElement;
        if (!modal.contains(antes)) (modal.querySelector('[data-foco]') || enfocables(modal).find((c) => !c.matches('[data-cerrar]')) || enfocables(modal)[0])?.focus();
      } else if (antes?.isConnected && (modal.contains(document.activeElement) || document.activeElement === document.body)) {
        antes.focus();
      }
    }).observe(modal, { attributes: true, attributeFilter: ['class'] });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.body.classList.remove('rail-open');
      // Las páginas que ya manejan Escape no llevan data-escape.
      const arriba = abiertas().at(-1);
      if (arriba?.hasAttribute('data-escape')) arriba.querySelector('[data-cerrar]')?.click();
    } else if (e.key === 'Tab') {
      const arriba = document.getElementById('modal-edicion') ? null : abiertas().at(-1);
      if (!arriba) return;
      const campos = enfocables(arriba);
      if (!campos.length) return;
      const extremo = e.shiftKey ? campos[0] : campos.at(-1);
      if (document.activeElement === extremo || !arriba.contains(document.activeElement)) {
        e.preventDefault();
        (e.shiftKey ? campos.at(-1) : campos[0]).focus();
      }
    } else if (e.key === '/' && !e.target.closest('input, textarea, select') && !abiertas().length) {
      const buscador = document.querySelector('[data-buscador]');
      if (buscador) { e.preventDefault(); buscador.focus(); buscador.select?.(); }
    }
  });

  // Al entrar a un campo numérico se selecciona el valor: escribir lo reemplaza.
  document.addEventListener('focusin', (e) => { if (e.target.matches?.('input[type=number]')) e.target.select(); });

  // Iconos escritos en el HTML como <i data-icono="nombre"></i>.
  function pintarIconos(raiz = document) {
    raiz.querySelectorAll('i[data-icono]').forEach((i) => { i.outerHTML = icono(i.dataset.icono, i.className); });
  }

  document.addEventListener('DOMContentLoaded', () => {
    pintarIconos();
    document.querySelectorAll('.modal').forEach(vigilar);
  });

  // Tablas que en celular se apilan: cada celda lleva el nombre de su columna.
  const etiquetarCeldas = (tabla) => {
    const titulos = [...tabla.tHead.rows[0].cells].map((th) => (th.querySelector('.sr-only') ? '' : th.textContent.trim()));
    const pintar = () => [...tabla.tBodies[0].rows].forEach((tr) => [...tr.cells].forEach((td, i) => {
      if (titulos[i] && !td.hasAttribute('colspan')) td.dataset.th = titulos[i];
    }));
    new MutationObserver(pintar).observe(tabla.tBodies[0], { childList: true });
    pintar();
  };
  const etiquetarTablas = () => document.querySelectorAll('.tbl-stack, .tbl-stack-lg').forEach(etiquetarCeldas);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', etiquetarTablas);
  else etiquetarTablas();

  window.UI = { botonTema: alMontar, icono, esc, dinero, cantidad, filasCarga, vacio, filaVacia, filaError, navegacion, navegacionCajero, pintarConexion, aviso, confirmar, pintarIconos };
})();
