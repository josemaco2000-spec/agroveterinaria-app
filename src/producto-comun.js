// Piezas compartidas para dar de alta productos desde Inventario y desde
// Compras: selector de categoría abierto (elegir o escribir una nueva) y
// subida de la imagen.
//
// Las categorías no tienen tabla propia: `productos.categoria` es texto
// libre. La lista sale de las ya usadas más las básicas de abajo, y una
// categoría nueva queda guardada con el primer producto que la use.
const CATEGORIAS_BASE = ['Vacunas', 'Medicamentos', 'Concentrados', 'Herramientas', 'Alimentos', 'Accesorios'];

// Para comparar sin distinguir mayúsculas ni tildes.
function claveCategoria(texto) {
  return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

// Quita < y > porque las tablas y el POS pintan la categoría como HTML.
function limpiarCategoria(texto) {
  const limpio = (texto || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
  return limpio.charAt(0).toUpperCase() + limpio.slice(1);
}

function unirCategorias(...listas) {
  const porClave = new Map();
  listas.flat().forEach((c) => {
    const limpia = limpiarCategoria(c);
    const clave = claveCategoria(limpia);
    if (limpia && !porClave.has(clave)) porClave.set(clave, limpia);
  });
  return [...porClave.values()].sort((a, b) => a.localeCompare(b, 'es'));
}

// Convierte un <input> (dentro de un contenedor `relative`) en selector.
// valor() devuelve la categoría final, reutilizando la existente si solo
// cambia en mayúsculas o tildes ("vacunas" -> "Vacunas").
function crearSelectorCategoria(input, supabase) {
  let categorias = unirCategorias(CATEGORIAS_BASE);
  let filtrar = false;
  let activa = -1;

  const lista = document.createElement('div');
  lista.id = `${input.id}-lista`;
  lista.setAttribute('role', 'listbox');
  lista.className = 'suggest hidden';
  input.after(lista);
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-controls', lista.id);
  input.setAttribute('aria-expanded', 'false');

  const abierta = () => !lista.classList.contains('hidden');
  const existente = (texto) => categorias.find((c) => claveCategoria(c) === claveCategoria(texto));

  function valor() {
    const limpia = limpiarCategoria(input.value);
    return existente(limpia) || limpia;
  }

  function cerrar() {
    lista.classList.add('hidden');
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    activa = -1;
  }

  function elegir(categoria) {
    categorias = unirCategorias(categorias, [categoria]);
    input.value = categoria;
    filtrar = false;
    cerrar();
  }

  function marcar(indice) {
    const opciones = [...lista.children];
    if (opciones.length === 0) return;
    activa = (indice + opciones.length) % opciones.length;
    opciones.forEach((o, i) => {
      o.setAttribute('aria-selected', String(i === activa));
    });
    input.setAttribute('aria-activedescendant', opciones[activa].id);
    opciones[activa].scrollIntoView({ block: 'nearest' });
  }

  function agregarOpcion(texto, categoria, clases) {
    const opcion = document.createElement('div');
    opcion.id = `${lista.id}-${lista.children.length}`;
    opcion.setAttribute('role', 'option');
    opcion.setAttribute('aria-selected', 'false');
    opcion.className = `suggest-item ${clases}`;
    opcion.textContent = texto;
    opcion.addEventListener('click', () => elegir(categoria));
    lista.appendChild(opcion);
  }

  function abrir() {
    const escrita = limpiarCategoria(input.value);
    const clave = filtrar ? claveCategoria(escrita) : '';
    lista.replaceChildren();
    activa = -1;
    input.removeAttribute('aria-activedescendant');
    categorias.filter((c) => claveCategoria(c).includes(clave))
      .forEach((c) => agregarOpcion(c, c, ''));
    if (escrita && !existente(escrita)) {
      agregarOpcion(`Agregar categoría "${escrita}"`, escrita, 'font-medium text-brand-ink');
    }
    lista.classList.remove('hidden');
    input.setAttribute('aria-expanded', 'true');
  }

  // Conserva el foco en el input al hacer clic o desplazar la lista.
  lista.addEventListener('mousedown', (e) => e.preventDefault());
  input.addEventListener('focus', () => { filtrar = false; abrir(); });
  input.addEventListener('click', () => { if (!abierta()) abrir(); });
  input.addEventListener('input', () => { filtrar = true; abrir(); });
  input.addEventListener('blur', () => { input.value = valor(); cerrar(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!abierta()) abrir();
      if (e.key === 'ArrowDown') marcar(activa + 1);
      else marcar(activa < 0 ? -1 : activa - 1);
    } else if (e.key === 'Enter' && abierta()) {
      e.preventDefault(); // no enviar el formulario mientras se elige
      if (activa >= 0) lista.children[activa].click();
      else if (valor()) elegir(valor());
    } else if (e.key === 'Escape' && abierta()) {
      e.stopPropagation(); // cierra solo la lista, no el modal
      cerrar();
    }
  });

  // Si la consulta falla quedan las básicas y se puede escribir otra.
  async function recargar() {
    const { data, error } = await supabase.from('productos').select('categoria');
    if (error) {
      console.warn('No se pudieron cargar las categorías:', error);
      return;
    }
    categorias = unirCategorias(CATEGORIAS_BASE, (data || []).map((p) => p.categoria), categorias);
    if (abierta()) abrir();
  }

  return { valor, recargar };
}

// Sube la imagen a Storage y devuelve su URL pública.
async function subirImagenProducto(supabase, file) {
  const cleanFileName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const filePath = `prod_${Date.now()}_${cleanFileName}`;

  const { error } = await supabase.storage.from('productos-imagenes').upload(filePath, file);
  if (error) {
    console.error('Error al subir imagen a Supabase Storage:', error);
    throw new Error(`Error al subir imagen: ${error.message || error}`);
  }

  const { data } = supabase.storage.from('productos-imagenes').getPublicUrl(filePath);
  return data?.publicUrl || null;
}

// Qué proveedores han surtido cada producto. El producto no guarda su proveedor:
// se deduce de las compras vigentes (sin anuladas ni renglones retirados).
// Solo lee. Devuelve Map(producto_id -> Map(proveedor_id -> nombre)).
async function proveedoresPorProducto(supabase) {
  const mapa = new Map();
  const TANDA = 1000; // tope de filas por consulta de Supabase
  for (let desde = 0; ; desde += TANDA) {
    const { data, error } = await supabase
      .from('compras')
      .select('*, proveedores (nombre), detalle_compras (producto_id, cantidad)')
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(desde, desde + TANDA - 1);
    if (error) throw error;
    (data || []).forEach((compra) => {
      if (!compra.proveedor_id || compra.anulada_en) return;
      (compra.detalle_compras || []).forEach((renglon) => {
        if (!(Number(renglon.cantidad) > 0)) return;
        if (!mapa.has(renglon.producto_id)) mapa.set(renglon.producto_id, new Map());
        mapa.get(renglon.producto_id).set(compra.proveedor_id, compra.proveedores?.nombre || 'Proveedor sin nombre');
      });
    });
    if (!data || data.length < TANDA) return mapa;
  }
}

// Aviso de existencia baja: la cantidad (en unidad base, sumando todas las
// ubicaciones) a la que toca volver a comprar. Se guarda en la tabla que ya
// existía para mínimos, `stock_minimo_ubicacion`, en la fila de Bodega
// Central: ahí entran las compras. Sin fila, rige el aviso general.
const AVISO_GENERAL = 10;
const UBICACION_BODEGA = '11111111-1111-1111-1111-111111111111';

// Map(producto_id -> cantidad), solo con los productos que tienen aviso propio.
async function avisosDeStock(supabase) {
  const { data, error } = await supabase
    .from('stock_minimo_ubicacion')
    .select('producto_id, stock_minimo')
    .eq('ubicacion_id', UBICACION_BODEGA);
  if (error) throw error;
  return new Map((data || []).map((m) => [m.producto_id, Number(m.stock_minimo) || 0]));
}

// cantidad null = volver al aviso general.
async function guardarAvisoDeStock(supabase, productoId, cantidad) {
  const tabla = supabase.from('stock_minimo_ubicacion');
  const { error } = cantidad === null
    ? await tabla.delete().eq('producto_id', productoId).eq('ubicacion_id', UBICACION_BODEGA)
    : await tabla.upsert({ producto_id: productoId, ubicacion_id: UBICACION_BODEGA, stock_minimo: cantidad }, { onConflict: 'producto_id,ubicacion_id' });
  if (error) throw error;
}

// Para el alta: el producto ya quedó creado, así que un fallo aquí solo avisa.
async function guardarAvisoDeAlta(supabase, productoId, input) {
  if (input.value.trim() === '') return;
  try {
    await guardarAvisoDeStock(supabase, productoId, Number(input.value));
  } catch (err) {
    console.error('Error al guardar el aviso de existencia baja:', err);
    window.UI.aviso('El producto se guardó, pero no su aviso de existencia baja. Ponlo desde Inventario, en la columna Estado.', 'error');
  }
}

window.ProductoComun = { crearSelectorCategoria, subirImagenProducto, proveedoresPorProducto, AVISO_GENERAL, UBICACION_BODEGA, avisosDeStock, guardarAvisoDeStock, guardarAvisoDeAlta };
