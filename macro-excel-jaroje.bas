' Macro para cargar en Excel todas las tablas de Jaroje (una hoja por tabla).
' Excel 2016 o posterior en Windows. No contiene la clave: Excel la pide y la guarda aparte.
'
' ANTES DE EJECUTARLA (una sola vez):
'   Datos > Desde la web > https://jaroje-app.vercel.app/api/reportes/reservas
'   Elige "Basico", usuario excel y la clave. En el nivel elige .../api/reportes
'   Pulsa Conectar y, cuando salga la vista previa, pulsa Cancelar.
'
' PARA EJECUTARLA: Alt+F11 > Insertar > Modulo > pega todo esto > F5

Option Explicit

Private Const BASE As String = "https://jaroje-app.vercel.app/api/reportes/"

Private fallos As String
Private cargadas As Long
Private parar As Boolean

' N = numero, D = fecha, F = fecha y hora. El resto queda como texto.
Public Sub CargarTablasJaroje()
    fallos = ""
    cargadas = 0
    parar = False

    Cargar "reservas", "noches:N,precio:N,anticipo:N,saldo:N,pagado_real:N,adultos:N,ninos:N,entrada:D,salida:D,creada:F"
    Cargar "movimientos", "monto:N,fecha:D,registrado:F"
    Cargar "cuentas", "saldo:N,actualizada:F"
    Cargar "comprobantes", "monto:N,recibido:F"
    Cargar "facturas_solicitadas", "monto:N,solicitada:F"
    Cargar "checkins", "entrada:D,salida:D,registrado:F"
    Cargar "habitaciones", "actualizado:F"
    Cargar "inventario", "existencias:N,minimo:N,creado:F"
    Cargar "tareas", "programada:D,creada:F,resuelta:F"
    Cargar "historial_empleados", "fecha:F"
    Cargar "nomina", "monto:N,registrado:F"
    Cargar "empleados", ""
    Cargar "whatsapp", "enviado:F"
    Cargar "mensajes_ota", "enviado:F"
    Cargar "conversaciones", "fecha:F"
    Cargar "llamadas", "enviada_el:F,atendida_el:F,recibida:F"
    Cargar "precios", "precio:N,fecha:D,actualizado:F"
    Cargar "reglas_de_precio", "precio:N,desde:D,hasta:D,creada:F"
    Cargar "ajustes", "actualizado:F"
    Cargar "portal_reservas", "creado:F,actualizado:F"
    Cargar "cotizaciones", "entrada:D,salida:D,adultos:N,ninos:N,noches:N,total:N,creada:F"
    Cargar "revisiones_precio", "revisado:F"

    If fallos = "" Then
        MsgBox "Listo: " & cargadas & " tablas cargadas." & vbCrLf & _
               "Para traer datos nuevos: Datos > Actualizar todo.", vbInformation
    Else
        MsgBox "Tablas cargadas: " & cargadas & vbCrLf & vbCrLf & "Con error:" & vbCrLf & fallos, vbExclamation
    End If
End Sub

Private Sub Cargar(ByVal tabla As String, ByVal tipos As String)
    Dim hoja As Worksheet

    If parar Then Exit Sub
    On Error GoTo Fallo

    PonerConsulta tabla, Formula(tabla, tipos)

    Set hoja = BuscarHoja(tabla)
    If hoja Is Nothing Then
        Set hoja = ThisOrActive().Worksheets.Add(After:=ThisOrActive().Worksheets(ThisOrActive().Worksheets.Count))
        hoja.Name = tabla
        On Error GoTo FalloHojaNueva
        With hoja.ListObjects.Add(SourceType:=0, Source:= _
            "OLEDB;Provider=Microsoft.Mashup.OleDb.1;Data Source=$Workbook$;Location=" & tabla & _
            ";Extended Properties=""""", Destination:=hoja.Range("A1")).QueryTable
            .CommandType = xlCmdSql
            .CommandText = Array("SELECT * FROM [" & tabla & "]")
            .PreserveFormatting = True
            .AdjustColumnWidth = True
            .Refresh BackgroundQuery:=False
        End With
    Else
        hoja.ListObjects(1).QueryTable.Refresh BackgroundQuery:=False
    End If

    cargadas = cargadas + 1
    Exit Sub

FalloHojaNueva:
    Anotar tabla, Err.Description
    ' Se quita la hoja a medias para que al repetir la macro se vuelva a crear
    Application.DisplayAlerts = False
    hoja.Delete
    Application.DisplayAlerts = True
    Exit Sub

Fallo:
    Anotar tabla, Err.Description
End Sub

Private Sub Anotar(ByVal tabla As String, ByVal motivo As String)
    fallos = fallos & "- " & tabla & ": " & Left$(motivo, 150) & vbCrLf
    ' Si falla la primera, casi siempre es la clave: no tiene sentido probar las demas
    If cargadas = 0 Then
        parar = True
        fallos = fallos & vbCrLf & "Se ha parado. Revisa el paso 'ANTES DE EJECUTARLA' y la clave."
    End If
End Sub

' El libro abierto que se ve (no el de la macro, por si se guarda en el libro personal)
Private Function ThisOrActive() As Workbook
    Set ThisOrActive = ActiveWorkbook
End Function

Private Sub PonerConsulta(ByVal nombre As String, ByVal texto As String)
    Dim consulta As Object
    For Each consulta In ThisOrActive().Queries
        If consulta.Name = nombre Then
            consulta.Formula = texto
            Exit Sub
        End If
    Next
    ThisOrActive().Queries.Add Name:=nombre, Formula:=texto
End Sub

Private Function BuscarHoja(ByVal nombre As String) As Worksheet
    Dim hoja As Worksheet
    For Each hoja In ThisOrActive().Worksheets
        If hoja.Name = nombre Then
            If hoja.ListObjects.Count > 0 Then
                Set BuscarHoja = hoja
                Exit Function
            End If
        End If
    Next
End Function

' Consulta de Power Query: descarga el CSV y pone el tipo a numeros y fechas
Private Function Formula(ByVal tabla As String, ByVal tipos As String) As String
    Dim lista As String, par As Variant, partes() As String, tipo As String

    If tipos <> "" Then
        For Each par In Split(tipos, ",")
            partes = Split(par, ":")
            Select Case partes(1)
                Case "N": tipo = "type number"
                Case "D": tipo = "type date"
                Case Else: tipo = "type datetime"
            End Select
            If lista <> "" Then lista = lista & ", "
            lista = lista & "{""" & partes(0) & """, " & tipo & "}"
        Next
    End If

    Formula = "let" & vbCrLf & _
        "    Csv = Csv.Document(Web.Contents(""" & BASE & tabla & """), [Delimiter="","", Encoding=65001, QuoteStyle=QuoteStyle.Csv])," & vbCrLf & _
        "    Titulos = Table.PromoteHeaders(Csv, [PromoteAllScalars=true])," & vbCrLf & _
        "    Tipos = Table.TransformColumnTypes(Titulos, {" & lista & "}, ""en-US"")" & vbCrLf & _
        "in" & vbCrLf & _
        "    Tipos"
End Function
