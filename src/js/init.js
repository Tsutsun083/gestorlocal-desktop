// init.js - Inicialización de datos y verificación de stock

import { setConfiguracion, setCategorias, setProductos, configuracion } from './state.js';
import { getConfiguracion, getCategorias, getProductos } from './database.js';

export async function cargarDatosIniciales() {
    try {
        const config = await getConfiguracion();
        if (config) {
            setConfiguracion({
                tasa_bcv: config.tasa_bcv_actual || 50.00,
                moneda_local: config.moneda_local === 'ARS' ? 'ARS' : 'VES',
                nombre_negocio: config.nombre_negocio || 'Mi Negocio',
                rif: config.rif || '',
                pago_movil_info: config.pago_movil_info || '',
                foto_negocio: config.foto_negocio || '',
                tema: config.tema || 'claro',
                color_primario: config.color_primario || '#2563eb'
            });
        }
        
        const cats = await getCategorias();
        setCategorias(cats || []);
        
        const prods = await getProductos();
        setProductos(prods || []);
        
        console.log('✅ Datos cargados:', {
            config: { ...configuracion, foto_negocio: configuracion.foto_negocio ? '[imagen]' : '' },
            categorias: cats.length,
            productos: prods.length
        });
        
    } catch (error) {
        console.error('Error cargando datos:', error);
        cargarDatosDemo();
    }
}

// Datos de demostración (fallback)
function cargarDatosDemo() {
    setConfiguracion({ 
        tasa_bcv: 50.20, 
        moneda_local: 'VES',
        nombre_negocio: 'Panadería Demo',
        rif: '',
        pago_movil_info: '',
        foto_negocio: '',
        tema: 'claro',
        color_primario: '#2563eb'
    });
    setCategorias([
        { id: 1, nombre: 'Panadería', icono: '🍞' },
        { id: 2, nombre: 'Bebidas', icono: '🥤' },
        { id: 3, nombre: 'Lácteos', icono: '🧀' }
    ]);
    setProductos([
        { id: 1, nombre: 'Pan Canilla', precio_base_usd: 3.00, margen_sugerido: 30,
          stock_actual: 10, stock_minimo: 5, categoria_nombre: 'Panadería', usar_calculo_automatico: 1 },
        { id: 2, nombre: 'Café', precio_base_usd: 2.50, margen_sugerido: 25,
          stock_actual: 15, stock_minimo: 5, categoria_nombre: 'Bebidas', usar_calculo_automatico: 1 },
        { id: 3, nombre: 'Leche', precio_base_usd: 3.50, margen_sugerido: 20,
          stock_actual: 8, stock_minimo: 5, categoria_nombre: 'Lácteos', usar_calculo_automatico: 1 }
    ]);
}