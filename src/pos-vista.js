// Presentación compartida por pos.js y cajero-pos.js: fichas del catálogo,
// renglones de la venta y selector de presentación. Solo genera HTML; los
// precios, subtotales y existencias llegan ya calculados.
;(() => {
const { icono, esc, dinero } = window.UI

const existencia = (prod) => `${UI.cantidad(prod.stock_base)} ${esc(prod.unidad_base)}`

// Toda la ficha es el botón: un toque agrega el producto.
function ficha({ prod, presentaciones }) {
  const varias = presentaciones.length > 1
  const precio = Math.min(...presentaciones.map((p) => Number(p.precio_venta) || 0))
  return `
    <button type="button" class="btn-agregar-carrito pos-item" data-producto-id="${prod.id}">
      <span class="flex w-full items-start gap-3">
        <span class="thumb">${prod.imagen_url ? `<img src="${esc(prod.imagen_url)}" alt="" loading="lazy">` : icono('producto')}</span>
        <span class="min-w-0 flex-1">
          <span class="line-clamp-2 font-medium">${esc(prod.nombre)}</span>
          <span class="block truncate text-sm text-ink-3">${esc(prod.codigo_barras || prod.categoria || 'General')}</span>
        </span>
      </span>
      <span class="mt-auto flex w-full items-end justify-between gap-2 pt-2.5">
        <span class="min-w-0"><span class="block text-lg font-semibold">${varias ? '<span class="text-sm font-normal text-ink-2">Desde</span> ' : ''}${dinero(precio)}</span><span class="block truncate text-sm text-ink-2">${varias ? `${presentaciones.length} presentaciones` : esc(presentaciones[0].nombre_presentacion)}</span></span>
        <span class="flex-none text-right text-sm text-ink-3">Hay ${existencia(prod)}</span>
      </span>
    </button>`
}

const mensajeCatalogo = (titulo, detalle) => `<div class="col-span-full">${window.UI.vacio(titulo, detalle, 'buscar')}</div>`
const CATALOGO_CARGANDO = '<div class="pos-item !cursor-default" aria-hidden="true"><span class="skeleton w-3/4"></span><span class="skeleton mt-3 w-1/2"></span><span class="skeleton mt-6 w-1/3"></span></div>'.repeat(9)

const VENTA_VACIA = window.UI.vacio('Sin productos todavía', 'Busca o escanea un producto y tócalo para agregarlo.', 'caja')

// datos: item, index, opciones (presentaciones del producto), precioEfectivo,
// subtotal, descuento (texto del %), base, disponible, excede
function renglon({ item, index, opciones, precioEfectivo, subtotal, descuento, base, disponible, excede }) {
  const unidad = esc(item.unidadBase || 'unidad')
  const nombre = esc(item.nombreProducto)
  const presentacion = opciones.length > 1
    ? `<select class="select-presentacion-item input !h-8 !w-auto max-w-full text-sm" data-index="${index}" aria-label="Presentación de ${nombre}">
        ${opciones.map((p) => `<option value="${p.id}" ${p.id === item.presentacionId ? 'selected' : ''}>${esc(p.nombre)} (x${p.factor}), Q${p.precio.toFixed(2)}</option>`).join('')}
      </select>`
    : `<span class="text-sm text-ink-2">${esc(item.nombrePresentacion)}, ${dinero(item.precioVenta)} c/u</span>`

  return `
    <div class="pos-line ${excede ? 'is-short' : ''}">
      <div class="flex items-baseline justify-between gap-3">
        <span class="min-w-0 font-medium">${nombre}</span>
        <span class="whitespace-nowrap font-semibold">${dinero(subtotal)}</span>
      </div>
      <div class="mt-1 flex flex-wrap items-center gap-2">
        ${presentacion}
        ${descuento ? `<span class="badge badge-warn">Q${precioEfectivo.toFixed(2)} c/u (-${descuento}%)</span>` : ''}
      </div>
      <div class="mt-2 flex items-center gap-1">
        <div class="stepper">
          <button type="button" class="btn-restar" data-index="${index}" aria-label="Quitar uno de ${nombre}">${icono('menos')}</button>
          <input type="number" step="0.001" min="0.001" inputmode="decimal" class="input-cantidad-item plain" value="${item.cantidad}" data-index="${index}" aria-label="Cantidad de ${nombre}">
          <button type="button" class="btn-sumar" data-index="${index}" aria-label="Agregar uno de ${nombre}">${icono('mas')}</button>
        </div>
        <button type="button" class="btn-max-item btn btn-ghost btn-sm" data-index="${index}" title="Poner toda la existencia disponible">Todo</button>
        <span class="ml-auto"></span>
        <button type="button" class="btn-descuento-item btn btn-ghost btn-icon btn-sm" data-index="${index}" title="Cambiar precio" aria-label="Cambiar precio de ${nombre}">${icono('descuento')}</button>
        <button type="button" class="btn-eliminar btn btn-danger-ghost btn-icon btn-sm" data-index="${index}" title="Quitar" aria-label="Quitar ${nombre}">${icono('eliminar')}</button>
      </div>
      <p class="mt-1 text-sm ${excede ? 'font-medium text-danger' : 'text-ink-3'}">${excede
        ? (Number(item.cantidad) > 0 ? `No alcanza: hay ${UI.cantidad(disponible)} ${unidad}` : 'Escribe una cantidad mayor a 0')
        : `Usa ${UI.cantidad(base)} de ${UI.cantidad(disponible)} ${unidad}`}</p>
    </div>`
}

function total(texto, renglones) {
  document.getElementById('total-carrito').textContent = texto
  document.getElementById('total-movil').textContent = texto
  document.getElementById('venta-cuenta').textContent = renglones ? `${renglones} producto${renglones === 1 ? '' : 's'}` : ''
}

// ok: se puede cobrar. vacia: no hay productos.
function botonCobrar({ ok, vacia }) {
  const boton = document.getElementById('btn-completar-venta')
  boton.disabled = !ok
  boton.textContent = ok || vacia ? 'Registrar venta' : 'Revisa las cantidades'
}

function marcarPago(tipo) {
  document.querySelectorAll('.btn-pago-opt').forEach((btn) => {
    const activo = btn.dataset.tipo === tipo
    btn.classList.toggle('is-active', activo)
    btn.classList.toggle('bg-emerald-600', activo)
    btn.setAttribute('aria-pressed', activo)
  })
}

// Ventana para elegir la presentación. Se agrega una vez a la página.
;(() => {
  const el = document.createElement('div')
  el.id = 'modal-pres-pos'
  el.className = 'modal hidden'
  el.dataset.escape = ''
  el.setAttribute('role', 'dialog')
  el.setAttribute('aria-modal', 'true')
  el.setAttribute('aria-labelledby', 'modal-pres-pos-titulo')
  el.innerHTML = `
    <div class="modal-box max-w-md">
      <div class="modal-head">
        <div><h2 id="modal-pres-pos-titulo" class="modal-title"></h2><p id="modal-pres-pos-stock" class="text-ink-2"></p></div>
        <button type="button" id="modal-pres-pos-cerrar" data-cerrar class="btn btn-ghost btn-icon btn-sm -mr-2" aria-label="Cerrar">${icono('cerrar')}</button>
      </div>
      <div id="modal-pres-pos-lista" class="modal-body !space-y-2"></div>
    </div>`
  document.body.append(el)
  el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('[data-cerrar]')) el.classList.add('hidden') })
})()

function elegirPresentacion(prod, presentaciones, alElegir) {
  const modal = document.getElementById('modal-pres-pos')
  document.getElementById('modal-pres-pos-titulo').textContent = prod.nombre
  document.getElementById('modal-pres-pos-stock').textContent = `Hay ${UI.cantidad(prod.stock_base)} ${prod.unidad_base}`
  document.getElementById('modal-pres-pos-lista').replaceChildren(...presentaciones.map((pres) => {
    const factor = Number(pres.factor_conversion) || 1
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'flex w-full items-center justify-between gap-3 rounded border border-line-strong px-4 py-3 text-left transition-colors hover:border-brand-ink hover:bg-brand-soft'
    btn.innerHTML = `<span><span class="font-medium">${esc(pres.nombre_presentacion)}</span>${factor === 1 ? '' : `<span class="block text-sm text-ink-3">${factor} ${esc(prod.unidad_base)}</span>`}</span><span class="text-lg font-semibold">${dinero(pres.precio_venta)}</span>`
    btn.addEventListener('click', () => {
      alElegir(pres)
      modal.classList.add('hidden')
    })
    return btn
  }))
  modal.classList.remove('hidden')
}

// Pide el precio rebajado. Devuelve una promesa con el monto, o null si se
// cancela. Es ventana propia y no prompt(): el navegador puede bloquear las
// nativas sin avisar y el botón parecía no hacer nada.
function pedirPrecio({ titulo, detalle, etiqueta, normal, actual, queEs }) {
  return new Promise((responder) => {
    const el = document.createElement('div')
    el.id = 'modal-precio-rebajado'
    el.className = 'modal'
    el.innerHTML = `
      <form class="modal-box max-w-md" role="dialog" aria-modal="true" aria-labelledby="precio-rebajado-titulo" novalidate>
        <div class="modal-head">
          <div><h2 id="precio-rebajado-titulo" class="modal-title">${esc(titulo)}</h2><p class="text-ink-2">${esc(detalle)}</p></div>
          <button type="button" data-cerrar class="btn btn-ghost btn-icon btn-sm -mr-2" aria-label="Cerrar">${icono('cerrar')}</button>
        </div>
        <div class="modal-body">
          <label class="label" for="precio-rebajado">${esc(etiqueta)}</label>
          <div class="money"><input type="text" inputmode="decimal" autocomplete="off" id="precio-rebajado" class="input input-lg" aria-describedby="precio-rebajado-error"></div>
          <p id="precio-rebajado-error" class="!mt-1.5 text-sm font-medium text-danger" role="alert"></p>
        </div>
        <div class="modal-foot">
          <button type="button" data-cerrar class="btn btn-secondary">Cancelar</button>
          <button type="submit" class="btn btn-primary">Continuar</button>
        </div>
      </form>`
    const input = el.querySelector('input')
    const antes = document.activeElement
    const fin = (valor) => {
      document.removeEventListener('keydown', escape, true)
      el.remove()
      antes?.focus?.()
      responder(valor)
    }
    const escape = (e) => { if (e.key === 'Escape') { e.stopPropagation(); fin(null) } }
    document.addEventListener('keydown', escape, true)
    el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('[data-cerrar]')) fin(null) })
    el.addEventListener('submit', (e) => {
      e.preventDefault()
      const monto = window.VentaOffline.leerPrecio(input.value)
      if (monto !== null && monto <= normal) return fin(monto)
      document.getElementById('precio-rebajado-error').textContent = `Ingrese un ${queEs} válido en quetzales, entre Q0.00 y Q${normal.toFixed(2)}.`
      input.setAttribute('aria-invalid', 'true')
      input.select()
    })
    document.body.append(el)
    input.value = actual.toFixed(2)
    input.focus()
    input.select()
  })
}

// Enter en el buscador (lo envía el lector de código de barras): si queda un
// solo producto lo agrega y limpia la búsqueda.
function alPresionarEnter(input, filtrar) {
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !input.value.trim()) return
    e.preventDefault()
    filtrar()
    const fichas = document.querySelectorAll('#grid-productos .btn-agregar-carrito')
    if (fichas.length !== 1) return
    fichas[0].click()
    input.value = ''
    filtrar()
  })
}

window.PosVista = { ficha, mensajeCatalogo, CATALOGO_CARGANDO, VENTA_VACIA, renglon, total, botonCobrar, marcarPago, elegirPresentacion, pedirPrecio, alPresionarEnter }
})()
