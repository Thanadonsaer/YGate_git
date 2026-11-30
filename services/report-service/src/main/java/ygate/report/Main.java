package ygate.report;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import net.sf.jasperreports.engine.JasperCompileManager;
import net.sf.jasperreports.engine.JasperExportManager;
import net.sf.jasperreports.engine.JasperFillManager;
import net.sf.jasperreports.engine.JasperPrint;
import net.sf.jasperreports.engine.JasperReport;
import net.sf.jasperreports.engine.data.JRMapCollectionDataSource;
import net.sf.jasperreports.engine.export.ooxml.JRXlsxExporter;
import net.sf.jasperreports.export.SimpleExporterInput;
import net.sf.jasperreports.export.SimpleOutputStreamExporterOutput;
import net.sf.jasperreports.export.SimpleXlsxReportConfiguration;

/**
 * JasperReports render engine for YGATE. It only lays reports out: platform-api
 * authorizes the user, computes every number, and POSTs
 * {"parameters": {...}, "rows": [...]} to /render?template=billing|production&format=pdf|xlsx.
 * Binds to loopback by default; nothing here is meant to face the internet.
 */
public final class Main {
  private static final String[] TEMPLATES = {"billing", "production"};
  private static final int MAX_BODY = 5 * 1024 * 1024;
  private static final ObjectMapper JSON = new ObjectMapper();

  public static void main(String[] args) throws Exception {
    String addr = System.getenv().getOrDefault("REPORT_HTTP_ADDR", "127.0.0.1:44443");
    int colon = addr.lastIndexOf(':');
    Map<String, JasperReport> templates = new HashMap<>();
    for (String name : TEMPLATES) {
      try (InputStream in = Main.class.getResourceAsStream("/reports/" + name + ".jrxml")) {
        templates.put(name, JasperCompileManager.compileReport(in));
      }
    }

    HttpServer server = HttpServer.create(new InetSocketAddress(addr.substring(0, colon), Integer.parseInt(addr.substring(colon + 1))), 0);
    server.createContext("/healthz", exchange -> send(exchange, 200, "text/plain", "ok".getBytes(StandardCharsets.UTF_8)));
    server.createContext("/render", exchange -> {
      try {
        if (!"POST".equals(exchange.getRequestMethod())) {
          send(exchange, 405, "text/plain", "POST only".getBytes(StandardCharsets.UTF_8));
          return;
        }
        Map<String, String> query = query(exchange.getRequestURI().getRawQuery());
        JasperReport template = templates.get(query.get("template"));
        String format = query.getOrDefault("format", "pdf");
        if (template == null || !(format.equals("pdf") || format.equals("xlsx"))) {
          send(exchange, 400, "text/plain", "unknown template or format".getBytes(StandardCharsets.UTF_8));
          return;
        }
        byte[] body = exchange.getRequestBody().readNBytes(MAX_BODY + 1);
        if (body.length > MAX_BODY) {
          send(exchange, 413, "text/plain", "payload too large".getBytes(StandardCharsets.UTF_8));
          return;
        }
        Map<String, Object> payload = JSON.readValue(body, Map.class);
        JasperPrint print = JasperFillManager.fillReport(template, normalize((Map<String, Object>) payload.getOrDefault("parameters", Map.of())),
            new JRMapCollectionDataSource(rows(payload.get("rows"))));
        if (format.equals("pdf")) {
          send(exchange, 200, "application/pdf", JasperExportManager.exportReportToPdf(print));
        } else {
          send(exchange, 200, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", xlsx(print));
        }
      } catch (Exception e) {
        e.printStackTrace();
        send(exchange, 500, "text/plain", ("render failed: " + e.getMessage()).getBytes(StandardCharsets.UTF_8));
      }
    });
    // Rendering is CPU-bound; a small pool keeps one slow report from blocking the rest.
    server.setExecutor(Executors.newFixedThreadPool(4));
    server.start();
    System.out.println("report-service listening on " + addr);
  }

  private static byte[] xlsx(JasperPrint print) throws Exception {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    JRXlsxExporter exporter = new JRXlsxExporter();
    exporter.setExporterInput(new SimpleExporterInput(print));
    exporter.setExporterOutput(new SimpleOutputStreamExporterOutput(out));
    SimpleXlsxReportConfiguration config = new SimpleXlsxReportConfiguration();
    config.setDetectCellType(true);
    config.setOnePagePerSheet(false);
    config.setRemoveEmptySpaceBetweenRows(true);
    config.setWhitePageBackground(false);
    exporter.setConfiguration(config);
    exporter.exportReport();
    return out.toByteArray();
  }

  /** JSON numbers arrive as Integer/Long/Double; the templates declare java.lang.Double. */
  private static Map<String, Object> normalize(Map<String, Object> in) {
    Map<String, Object> out = new LinkedHashMap<>();
    in.forEach((key, value) -> out.put(key, value instanceof Number n && !(value instanceof Double) ? Double.valueOf(n.doubleValue()) : value));
    return out;
  }

  @SuppressWarnings("unchecked")
  private static List<Map<String, ?>> rows(Object value) {
    List<Map<String, ?>> rows = new ArrayList<>();
    if (value instanceof List<?> list) {
      for (Object row : list) {
        if (row instanceof Map<?, ?> map) rows.add(normalize((Map<String, Object>) map));
      }
    }
    return rows;
  }

  private static Map<String, String> query(String raw) {
    Map<String, String> out = new HashMap<>();
    if (raw == null) return out;
    for (String pair : raw.split("&")) {
      int eq = pair.indexOf('=');
      if (eq > 0) out.put(pair.substring(0, eq), URLDecoder.decode(pair.substring(eq + 1), StandardCharsets.UTF_8));
    }
    return out;
  }

  private static void send(HttpExchange exchange, int status, String type, byte[] body) throws IOException {
    exchange.getResponseHeaders().set("Content-Type", type);
    exchange.sendResponseHeaders(status, body.length);
    exchange.getResponseBody().write(body);
    exchange.close();
  }
}
