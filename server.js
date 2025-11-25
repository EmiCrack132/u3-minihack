const express = require('express');
const app = express();
const path = require('path');
const bodyParser = require('body-parser');
const mysql = require('mysql2');
const session = require('express-session');
const bcrypt = require('bcrypt');
const multer = require('multer');
const xlsx = require('xlsx');
const upload = multer({ dest: 'uploads/' });

require('dotenv').config();
const port = process.env.PORT || 3000;

// Configuración de la sesión
app.use(session({
  secret: 'secretKey',
  resave: false,
  saveUninitialized: false,
}));

app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// Configurar conexión a MySQL
const connection = mysql.createConnection({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME
});

connection.connect(err => {
  if (err) {
    console.error('Error al conectar con la base de datos:', err);
    return;
  }
  console.log('Conexión exitosa a la base de datos');
});

// Middleware
function requireLogin(req, res, next) {
  if (!req.session.user) {
    return res.redirect('/login.html');
  }
  next();
}

// Función para enviar errores con página HTML
function sendError(res, title, message, backUrl = null) {
  const encodedTitle = encodeURIComponent(title);
  const encodedMessage = encodeURIComponent(message);
  
  if (backUrl) {
    res.redirect(`/error.html?title=${encodedTitle}&message=${encodedMessage}&back=${encodeURIComponent(backUrl)}`);
  } else {
    res.redirect(`/error.html?title=${encodedTitle}&message=${encodedMessage}`);
  }
}

function requireRole(role) {
  return (req, res, next) => {
    if (req.session.user && role.includes(req.session.user.rol)) {  
      next();
    } else {
      const rolNombre = req.session.user?.rol || 'Desconocido';
      
      // Si la petición espera JSON (fetch), devolver JSON
      if (req.headers['content-type'] === 'application/json' || req.xhr || req.headers.accept?.includes('application/json')) {
        return res.status(403).json({ 
          error: `Tu rol (${rolNombre}) no tiene permisos para realizar esta acción. Solo los roles ${role.join(', ')} pueden acceder.` 
        });
      }
      
      // Si es una petición normal (formulario), redirigir a error.html
      sendError(
        res, 
        'Acceso Denegado', 
        `Tu rol (${rolNombre}) no tiene permisos para realizar esta acción. Solo los roles ${role.join(', ')} pueden acceder.`
      );
    }
  };
}

// RUTA PROTEGIDA PRINCIPAL
app.get('/', requireLogin, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ========== RUTAS DE AUTENTICACIÓN ==========

// Registro de usuario
app.post('/registro', (req, res) => {
  const { nombre, correo, password, rol } = req.body;

  const rolesValidos = ['ADMIN', 'ASISTENTE', 'AUDITOR'];
  if (rol && !rolesValidos.includes(rol)) {
    return sendError(res, 'Rol Inválido', 'El rol seleccionado no es válido. Por favor, selecciona un rol correcto.');
  }

  const checkEmail = 'SELECT id FROM usuarios WHERE correo = ?';
  connection.query(checkEmail, [correo], (err, results) => {
    if (err) {
      return sendError(res, 'Error de Base de Datos', 'No se pudo verificar el correo. Intenta nuevamente.');
    }
    
    if (results.length > 0) {
      return sendError(res, 'Correo Ya Registrado', 'Este correo electrónico ya está registrado. Intenta con otro o inicia sesión.');
    }

    const hashedPassword = bcrypt.hashSync(password, 10);
    const insertUser = 'INSERT INTO usuarios (nombre, correo, password_hash, rol) VALUES (?, ?, ?, ?)';
    const rolFinal = rol || 'ASISTENTE';
    
    connection.query(insertUser, [nombre, correo, hashedPassword, rolFinal], (err) => {
      if (err) return sendError(res, 'Error al Registrar', 'No se pudo completar el registro. Intenta nuevamente.');
      res.redirect('/login.html');
    });
  });
});

// Iniciar sesión
app.post('/login', (req, res) => {
  const { correo, password } = req.body;
  console.log('Intentando login con:', correo);
  
  connection.query('SELECT * FROM usuarios WHERE correo = ?', [correo], (err, results) => {
    if (err) {
      return sendError(res, 'Error de Servidor', 'No se pudo completar el inicio de sesión. Intenta nuevamente.');
    }

    if (results.length === 0) {
      return sendError(res, 'Usuario No Encontrado', 'No existe una cuenta con este correo electrónico. Verifica tus datos o regístrate.');
    }

    const user = results[0];

    const isPasswordValid = bcrypt.compareSync(password, user.password_hash);
    if (!isPasswordValid) {
      return sendError(res, 'Contraseña Incorrecta', 'La contraseña ingresada no es correcta. Verifica e intenta nuevamente.');
    }

    req.session.user = {
      id: user.id,
      nombre: user.nombre,
      correo: user.correo,
      rol: user.rol
    };
    console.log("Inicio de sesión exitoso -", user.nombre, "- Rol:", user.rol);
    
    res.redirect('/');
  });
});

// Cerrar sesión
app.get('/logout', (req, res) => {
  req.session.destroy();
  res.redirect('/login.html');
});

// ========== RUTAS DE API ==========

// Obtener rol del usuario actual
app.get('/rol-usuario', requireLogin, (req, res) => {
  res.json({ rol: req.session.user.rol });
});

// Menú dinámico según rol
app.get('/menu', requireLogin, (req, res) => {
  const rol = req.session.user.rol;
  let menuItems = [
    { nombre: 'Inicio', url: '/' },
    { nombre: 'Instrumentos', url: '/instrumentos.html' },
    { nombre: 'Préstamos', url: '/prestamos.html' }, // ← AGREGAR ESTA LÍNEA
    { nombre: 'Búsqueda', url: '/busqueda.html' },
    { nombre: 'Gestión Excel', url: '/equipos.html' }
  ];

  // Solo ADMIN puede ver usuarios
  if (rol === 'ADMIN') {
    menuItems.push({ nombre: 'Usuarios', url: '/usuarios.html' });
  }

  menuItems.push({ nombre: 'Cerrar Sesión', url: '/logout' });

  res.json(menuItems);
});

// ========== RUTAS DE INSTRUMENTOS ==========

// Crear instrumento (solo ADMIN)
app.post('/instrumentos', requireLogin, requireRole(['ADMIN']), (req, res) => {
  const { nombre, categoria, estado, ubicacion } = req.body;
  
  if (!nombre || !categoria) {
    return res.status(400).json({ error: 'Nombre y categoría son requeridos' });
  }
  
  const query = 'INSERT INTO instrumentos (nombre, categoria, estado, ubicacion) VALUES (?, ?, ?, ?)';
  const estadoFinal = estado || 'DISPONIBLE';
  
  connection.query(query, [nombre, categoria, estadoFinal, ubicacion], (err, result) => {
    if (err) {
      console.error('Error al crear instrumento:', err);
      return res.status(500).json({ error: 'Error al crear instrumento' });
    }
    
    res.json({ 
      mensaje: 'Instrumento creado exitosamente',
      id: result.insertId 
    });
  });
});

// Editar instrumento (ADMIN y ASISTENTE)
app.put('/instrumentos/:id', requireLogin, requireRole(['ADMIN', 'ASISTENTE']), (req, res) => {
  const { id } = req.params;
  const { nombre, categoria, estado, ubicacion } = req.body;
  
  if (!nombre || !categoria || !estado) {
    return res.status(400).json({ error: 'Nombre, categoría y estado son requeridos' });
  }
  
  const query = 'UPDATE instrumentos SET nombre = ?, categoria = ?, estado = ?, ubicacion = ? WHERE id = ?';
  
  connection.query(query, [nombre, categoria, estado, ubicacion, id], (err, result) => {
    if (err) {
      console.error('Error al actualizar instrumento:', err);
      return res.status(500).json({ error: 'Error al actualizar instrumento' });
    }
    
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Instrumento no encontrado' });
    }
    
    res.json({ mensaje: 'Instrumento actualizado exitosamente' });
  });
});

// Eliminar instrumento (solo ADMIN)
app.delete('/instrumentos/:id', requireLogin, requireRole(['ADMIN']), (req, res) => {
  const { id } = req.params;
  const query = 'DELETE FROM instrumentos WHERE id = ?';
  
  connection.query(query, [id], (err, result) => {
    if (err) {
      console.error('Error al eliminar instrumento:', err);
      return res.status(500).json({ error: 'Error al eliminar instrumento' });
    }
    
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Instrumento no encontrado' });
    }
    
    res.json({ mensaje: 'Instrumento eliminado exitosamente' });
  });
});

// Obtener un instrumento por ID (todos los roles autenticados)
app.get('/instrumentos/:id', requireLogin, (req, res) => {
  const { id } = req.params;
  const query = 'SELECT * FROM instrumentos WHERE id = ?';
  
  connection.query(query, [id], (err, results) => {
    if (err) {
      console.error('Error al obtener instrumento:', err);
      return res.status(500).json({ error: 'Error al obtener instrumento' });
    }
    
    if (results.length === 0) {
      return res.status(404).json({ error: 'Instrumento no encontrado' });
    }
    
    res.json(results[0]);
  });
});

// Obtener todos los instrumentos (todos los roles autenticados)
app.get('/instrumentos', requireLogin, (req, res) => {
  const query = 'SELECT * FROM instrumentos ORDER BY id DESC';
  connection.query(query, (err, results) => {
    if (err) {
      console.error('Error al obtener instrumentos:', err);
      return res.status(500).json({ error: 'Error al obtener instrumentos' });
    }
    res.json(results);
  });
});

// Búsqueda de instrumentos (ya no se usa pero la dejo por si acaso)
app.get('/buscar-instrumentos', requireLogin, (req, res) => {
  const query = req.query.query;
  
  if (!query || query.trim() === '') {
    return res.json([]);
  }

  const searchQuery = `
    SELECT * FROM instrumentos 
    WHERE nombre LIKE ? 
    OR categoria LIKE ? 
    OR estado LIKE ? 
    OR ubicacion LIKE ?
    ORDER BY id DESC
    LIMIT 50
  `;
  
  const searchTerm = `%${query}%`;
  
  connection.query(searchQuery, [searchTerm, searchTerm, searchTerm, searchTerm], (err, results) => {
    if (err) {
      console.error('Error en la búsqueda:', err);
      return res.status(500).json({ error: 'Error en la búsqueda' });
    }
    res.json(results);
  });
});

// ========== RUTAS DE EXCEL PARA INSTRUMENTOS ==========

// Subir instrumentos desde Excel (solo ADMIN)
app.post('/upload-instrumentos', requireLogin, requireRole(['ADMIN']), upload.single('excelFile'), (req, res) => {
  if (!req.file) {
    return sendError(res, 'Archivo No Seleccionado', 'No se seleccionó ningún archivo. Por favor, selecciona un archivo Excel válido.');
  }

  const filePath = req.file.path;
  
  try {
    const workbook = xlsx.readFile(filePath);
    const sheetName = workbook.SheetNames[0];
    const data = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName]);

    if (data.length === 0) {
      return sendError(res, 'Archivo Vacío', 'El archivo Excel está vacío o no tiene el formato correcto. Verifica que tenga las columnas: nombre, categoria, estado, ubicacion.');
    }

    let insertados = 0;
    let errores = 0;

    data.forEach(row => {
      const { nombre, categoria, estado, ubicacion } = row;
      
      if (!nombre || !categoria) {
        errores++;
        return;
      }

      const estadosValidos = ['DISPONIBLE', 'PRESTADO', 'MANTENIMIENTO'];
      const estadoFinal = estado && estadosValidos.includes(estado.toUpperCase()) 
        ? estado.toUpperCase() 
        : 'DISPONIBLE';

      const sql = `INSERT INTO instrumentos (nombre, categoria, estado, ubicacion) VALUES (?, ?, ?, ?)`;
      
      connection.query(sql, [nombre, categoria, estadoFinal, ubicacion || null], err => {
        if (err) {
          console.error('Error al insertar instrumento:', err);
          errores++;
        } else {
          insertados++;
        }
      });
    });

    setTimeout(() => {
      res.send(`
        <!DOCTYPE html>
        <html lang="es">
        <head>
          <meta charset="UTF-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Carga Exitosa</title>
          <style>
            body { font-family: Arial, sans-serif; display: flex; justify-content: center; align-items: center; min-height: 100vh; margin: 0; background-color: #f5f5f5; }
            .success-container { background: white; padding: 40px; border-radius: 10px; box-shadow: 0 2px 10px rgba(0,0,0,0.1); text-align: center; max-width: 500px; }
            .success-icon { font-size: 60px; color: #27ae60; margin-bottom: 20px; }
            h1 { color: #27ae60; margin-bottom: 10px; }
            p { color: #666; margin: 10px 0; }
            .btn { display: inline-block; padding: 12px 30px; background-color: #3498db; color: white; text-decoration: none; border-radius: 5px; margin: 5px; }
            .btn:hover { background-color: #2980b9; }
          </style>
        </head>
        <body>
          <div class="success-container">
            <div class="success-icon">✅</div>
            <h1>Carga Completada</h1>
            <p><strong>Instrumentos insertados:</strong> ${insertados}</p>
            <p><strong>Errores:</strong> ${errores}</p>
            <div style="margin-top: 30px;">
              <a href="/equipos.html" class="btn">Volver a Gestión Excel</a>
              <a href="/instrumentos.html" class="btn">Ver Instrumentos</a>
            </div>
          </div>
        </body>
        </html>
      `);
    }, 1000);

  } catch (error) {
    console.error('Error al procesar el archivo:', error);
    return sendError(res, 'Error al Procesar Archivo', 'No se pudo procesar el archivo Excel. Verifica que sea un archivo válido (.xlsx o .xls).');
  }
});

// Descargar instrumentos en Excel (todos los roles autenticados)
app.get('/download-instrumentos', requireLogin, (req, res) => {
  const sql = `SELECT * FROM instrumentos ORDER BY id ASC`;
  
  connection.query(sql, (err, results) => {
    if (err) {
      console.error('Error al obtener instrumentos:', err);
      return sendError(res, 'Error de Base de Datos', 'No se pudieron obtener los instrumentos para generar el archivo Excel.');
    }

    if (results.length === 0) {
      return sendError(res, 'Sin Datos', 'No hay instrumentos registrados para descargar. Agrega instrumentos primero.');
    }

    try {
      const worksheet = xlsx.utils.json_to_sheet(results);
      const workbook = xlsx.utils.book_new();
      xlsx.utils.book_append_sheet(workbook, worksheet, 'Instrumentos');

      const filePath = path.join(__dirname, 'uploads', 'instrumentos.xlsx');
      xlsx.writeFile(workbook, filePath);
      
      res.download(filePath, 'instrumentos.xlsx', (err) => {
        if (err) {
          console.error('Error al descargar archivo:', err);
        }
      });
    } catch (error) {
      console.error('Error al crear el archivo Excel:', error);
      return sendError(res, 'Error al Crear Archivo', 'No se pudo crear el archivo Excel. Intenta nuevamente.');
    }
  });
});

// ========== RUTAS DE USUARIOS (solo ADMIN) ==========

// Obtener todos los usuarios
app.get('/usuarios', requireLogin, requireRole(['ADMIN']), (req, res) => {
  const query = 'SELECT id, nombre, correo, rol FROM usuarios ORDER BY id DESC';
  connection.query(query, (err, results) => {
    if (err) {
      console.error('Error al obtener usuarios:', err);
      return res.status(500).json({ error: 'Error al obtener usuarios' });
    }
    res.json(results);
  });
});

// Obtener un usuario por ID
app.get('/usuarios/:id', requireLogin, requireRole(['ADMIN']), (req, res) => {
  const { id } = req.params;
  const query = 'SELECT id, nombre, correo, rol FROM usuarios WHERE id = ?';
  
  connection.query(query, [id], (err, results) => {
    if (err) {
      console.error('Error al obtener usuario:', err);
      return res.status(500).json({ error: 'Error al obtener usuario' });
    }
    
    if (results.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }
    
    res.json(results[0]);
  });
});

// Crear usuario
app.post('/usuarios', requireLogin, requireRole(['ADMIN']), (req, res) => {
  const { nombre, correo, password, rol } = req.body;
  
  if (!nombre || !correo || !password || !rol) {
    return res.status(400).json({ error: 'Todos los campos son requeridos' });
  }

  if (password.length < 6) {
    return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });
  }

  const rolesValidos = ['ADMIN', 'ASISTENTE', 'AUDITOR'];
  if (!rolesValidos.includes(rol)) {
    return res.status(400).json({ error: 'Rol inválido' });
  }

  // Verificar si el correo ya existe
  const checkEmail = 'SELECT id FROM usuarios WHERE correo = ?';
  connection.query(checkEmail, [correo], (err, results) => {
    if (err) {
      return res.status(500).json({ error: 'Error al verificar correo' });
    }
    
    if (results.length > 0) {
      return res.status(400).json({ error: 'El correo ya está registrado' });
    }

    const hashedPassword = bcrypt.hashSync(password, 10);
    const insertUser = 'INSERT INTO usuarios (nombre, correo, password_hash, rol) VALUES (?, ?, ?, ?)';
    
    connection.query(insertUser, [nombre, correo, hashedPassword, rol], (err, result) => {
      if (err) {
        console.error('Error al crear usuario:', err);
        return res.status(500).json({ error: 'Error al crear usuario' });
      }
      
      res.json({ 
        mensaje: 'Usuario creado exitosamente',
        id: result.insertId 
      });
    });
  });
});

// Editar usuario
app.put('/usuarios/:id', requireLogin, requireRole(['ADMIN']), (req, res) => {
  const { id } = req.params;
  const { nombre, correo, password, rol } = req.body;
  
  if (!nombre || !correo || !rol) {
    return res.status(400).json({ error: 'Nombre, correo y rol son requeridos' });
  }

  const rolesValidos = ['ADMIN', 'ASISTENTE', 'AUDITOR'];
  if (!rolesValidos.includes(rol)) {
    return res.status(400).json({ error: 'Rol inválido' });
  }

  // Verificar si el correo ya existe en otro usuario
  const checkEmail = 'SELECT id FROM usuarios WHERE correo = ? AND id != ?';
  connection.query(checkEmail, [correo, id], (err, results) => {
    if (err) {
      return res.status(500).json({ error: 'Error al verificar correo' });
    }
    
    if (results.length > 0) {
      return res.status(400).json({ error: 'El correo ya está registrado por otro usuario' });
    }

    // Si se proporciona nueva contraseña, actualizarla
    let query, params;
    if (password && password.trim() !== '') {
      if (password.length < 6) {
        return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });
      }
      const hashedPassword = bcrypt.hashSync(password, 10);
      query = 'UPDATE usuarios SET nombre = ?, correo = ?, password_hash = ?, rol = ? WHERE id = ?';
      params = [nombre, correo, hashedPassword, rol, id];
    } else {
      query = 'UPDATE usuarios SET nombre = ?, correo = ?, rol = ? WHERE id = ?';
      params = [nombre, correo, rol, id];
    }
    
    connection.query(query, params, (err, result) => {
      if (err) {
        console.error('Error al actualizar usuario:', err);
        return res.status(500).json({ error: 'Error al actualizar usuario' });
      }
      
      if (result.affectedRows === 0) {
        return res.status(404).json({ error: 'Usuario no encontrado' });
      }
      
      res.json({ mensaje: 'Usuario actualizado exitosamente' });
    });
  });
});

// Eliminar usuario
app.delete('/usuarios/:id', requireLogin, requireRole(['ADMIN']), (req, res) => {
  const { id } = req.params;
  
  // Evitar que el admin se elimine a sí mismo
  if (parseInt(id) === req.session.user.id) {
    return res.status(400).json({ error: 'No puedes eliminar tu propia cuenta' });
  }
  
  const query = 'DELETE FROM usuarios WHERE id = ?';
  
  connection.query(query, [id], (err, result) => {
    if (err) {
      console.error('Error al eliminar usuario:', err);
      return res.status(500).json({ error: 'Error al eliminar usuario' });
    }
    
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }
    
    res.json({ mensaje: 'Usuario eliminado exitosamente' });
  });
});

// ========== RUTAS DE PRÉSTAMOS ==========

// Obtener todos los préstamos (con información del instrumento)
app.get('/prestamos', requireLogin, (req, res) => {
  const query = `
    SELECT 
      p.id, 
      p.instrumento_id, 
      p.usuario_correo, 
      p.fecha_salida, 
      p.fecha_regreso,
      i.nombre AS instrumento_nombre,
      i.categoria AS instrumento_categoria
    FROM prestamos p
    JOIN instrumentos i ON p.instrumento_id = i.id
    ORDER BY p.fecha_salida DESC
  `;
  
  connection.query(query, (err, results) => {
    if (err) {
      console.error('Error al obtener préstamos:', err);
      return res.status(500).json({ error: 'Error al obtener préstamos' });
    }
    res.json(results);
  });
});

// Obtener solo préstamos activos (sin fecha de regreso)
app.get('/prestamos/activos', requireLogin, (req, res) => {
  const query = `
    SELECT 
      p.id, 
      p.instrumento_id, 
      p.usuario_correo, 
      p.fecha_salida,
      i.nombre AS instrumento_nombre,
      i.categoria AS instrumento_categoria
    FROM prestamos p
    JOIN instrumentos i ON p.instrumento_id = i.id
    WHERE p.fecha_regreso IS NULL
    ORDER BY p.fecha_salida ASC
  `;
  
  connection.query(query, (err, results) => {
    if (err) {
      console.error('Error al obtener préstamos activos:', err);
      return res.status(500).json({ error: 'Error al obtener préstamos activos' });
    }
    res.json(results);
  });
});

// Registrar nuevo préstamo (ADMIN y ASISTENTE)
app.post('/prestamos', requireLogin, requireRole(['ADMIN', 'ASISTENTE']), (req, res) => {
  const { instrumento_id, usuario_correo } = req.body;
  
  if (!instrumento_id || !usuario_correo) {
    return res.status(400).json({ error: 'Instrumento y correo de usuario son requeridos' });
  }
  
  // Verificar que el instrumento existe y está disponible
  const checkInstrumento = 'SELECT estado FROM instrumentos WHERE id = ?';
  connection.query(checkInstrumento, [instrumento_id], (err, results) => {
    if (err) {
      console.error('Error al verificar instrumento:', err);
      return res.status(500).json({ error: 'Error al verificar instrumento' });
    }
    
    if (results.length === 0) {
      return res.status(404).json({ error: 'Instrumento no encontrado' });
    }
    
    if (results[0].estado !== 'DISPONIBLE') {
      return res.status(400).json({ error: 'El instrumento no está disponible para préstamo' });
    }
    
    // Insertar préstamo
    const insertPrestamo = 'INSERT INTO prestamos (instrumento_id, usuario_correo) VALUES (?, ?)';
    connection.query(insertPrestamo, [instrumento_id, usuario_correo], (err, result) => {
      if (err) {
        console.error('Error al registrar préstamo:', err);
        return res.status(500).json({ error: 'Error al registrar préstamo' });
      }
      
      // Actualizar estado del instrumento a PRESTADO
      const updateInstrumento = 'UPDATE instrumentos SET estado = ? WHERE id = ?';
      connection.query(updateInstrumento, ['PRESTADO', instrumento_id], (err) => {
        if (err) {
          console.error('Error al actualizar estado del instrumento:', err);
          return res.status(500).json({ error: 'Error al actualizar estado del instrumento' });
        }
        
        res.json({ 
          mensaje: 'Préstamo registrado exitosamente',
          id: result.insertId 
        });
      });
    });
  });
});

// Devolver instrumento (ADMIN y ASISTENTE)
app.put('/prestamos/:id/devolver', requireLogin, requireRole(['ADMIN', 'ASISTENTE']), (req, res) => {
  const { id } = req.params;
  
  // Obtener el instrumento_id del préstamo
  const getPrestamo = 'SELECT instrumento_id FROM prestamos WHERE id = ? AND fecha_regreso IS NULL';
  connection.query(getPrestamo, [id], (err, results) => {
    if (err) {
      console.error('Error al obtener préstamo:', err);
      return res.status(500).json({ error: 'Error al obtener préstamo' });
    }
    
    if (results.length === 0) {
      return res.status(404).json({ error: 'Préstamo no encontrado o ya fue devuelto' });
    }
    
    const instrumento_id = results[0].instrumento_id;
    
    // Actualizar fecha de regreso
    const updatePrestamo = 'UPDATE prestamos SET fecha_regreso = CURRENT_TIMESTAMP WHERE id = ?';
    connection.query(updatePrestamo, [id], (err) => {
      if (err) {
        console.error('Error al actualizar préstamo:', err);
        return res.status(500).json({ error: 'Error al actualizar préstamo' });
      }
      
      // Actualizar estado del instrumento a DISPONIBLE
      const updateInstrumento = 'UPDATE instrumentos SET estado = ? WHERE id = ?';
      connection.query(updateInstrumento, ['DISPONIBLE', instrumento_id], (err) => {
        if (err) {
          console.error('Error al actualizar estado del instrumento:', err);
          return res.status(500).json({ error: 'Error al actualizar estado del instrumento' });
        }
        
        res.json({ mensaje: 'Instrumento devuelto exitosamente' });
      });
    });
  });
});


// Servir archivos estáticos AL FINAL
app.use(express.static(path.join(__dirname, 'public')));

// Iniciar el servidor
app.listen(port, () => {
  console.log(`Servidor corriendo en http://localhost:${port}`);
});