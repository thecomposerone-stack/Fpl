package com.fpledge.app;

import android.content.res.AssetManager;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class LocalAssetHttpServer {

    private static final int PREFERRED_PORT = 31845;
    private static final String ASSET_ROOT = "web";
    private static final Set<String> PROXY_ALLOWED_HOSTS = new HashSet<>(Arrays.asList(
            "fantasy.premierleague.com",
            "raw.githubusercontent.com",
            "site.api.espn.com",
            "www.thesportsdb.com",
            "cdn.jsdelivr.net"
    ));

    private final AssetManager assets;
    private final String defaultApiBaseUrl;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private ServerSocket serverSocket;
    private volatile boolean running = false;
    private int boundPort = PREFERRED_PORT;

    public LocalAssetHttpServer(AssetManager assets, String defaultApiBaseUrl) {
        this.assets = assets;
        this.defaultApiBaseUrl = defaultApiBaseUrl == null ? "" : defaultApiBaseUrl.trim();
    }

    public synchronized void start() throws IOException {
        if (running) return;
        serverSocket = new ServerSocket();
        serverSocket.setReuseAddress(true);
        try {
            serverSocket.bind(new InetSocketAddress(PREFERRED_PORT));
        } catch (IOException busy) {
            serverSocket = new ServerSocket();
            serverSocket.setReuseAddress(true);
            serverSocket.bind(new InetSocketAddress(0));
        }
        boundPort = serverSocket.getLocalPort();
        running = true;

        Thread acceptThread = new Thread(() -> {
            while (running) {
                try {
                    Socket client = serverSocket.accept();
                    if (!client.getInetAddress().isLoopbackAddress()) {
                        try {
                            client.close();
                        } catch (IOException ignored) {
                        }
                        continue;
                    }
                    pool.execute(() -> handleClient(client));
                } catch (IOException e) {
                    if (running) {
                        // Ignore transient accept interrupts
                    }
                }
            }
        }, "fpl-edge-http-accept");
        acceptThread.setDaemon(true);
        acceptThread.start();
    }

    public int getPort() {
        return boundPort;
    }

    public String getBaseUrl() {
        return "http://localhost:" + boundPort;
    }

    public synchronized void stop() {
        running = false;
        if (serverSocket != null) {
            try {
                serverSocket.close();
            } catch (IOException ignored) {
            }
            serverSocket = null;
        }
        pool.shutdownNow();
    }

    private void handleClient(Socket socket) {
        try (Socket s = socket) {
            s.setSoTimeout(20000);
            BufferedReader reader = new BufferedReader(
                    new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8));
            String requestLine = reader.readLine();
            if (requestLine == null || requestLine.isEmpty()) {
                return;
            }
            // Drain headers
            String headerLine;
            while ((headerLine = reader.readLine()) != null && !headerLine.isEmpty()) {
                // Consume request headers
            }

            String[] parts = requestLine.split(" ");
            if (parts.length < 2) {
                writeResponse(s.getOutputStream(), 400, "text/plain; charset=utf-8",
                        "Bad Request".getBytes(StandardCharsets.UTF_8), false);
                return;
            }

            String method = parts[0].toUpperCase(Locale.US);
            String rawTarget = parts[1];
            OutputStream out = s.getOutputStream();

            if ("OPTIONS".equals(method)) {
                writeResponse(out, 204, "text/plain", new byte[0], true);
                return;
            }

            boolean headOnly = "HEAD".equals(method);
            String pathOnly = rawTarget;
            String queryString = "";
            int qIdx = rawTarget.indexOf('?');
            if (qIdx >= 0) {
                pathOnly = rawTarget.substring(0, qIdx);
                queryString = rawTarget.substring(qIdx + 1);
            }

            if ("/__proxy".equals(pathOnly)) {
                handleProxyRequest(out, queryString, headOnly);
                return;
            }

            serveStaticAsset(out, pathOnly, headOnly);
        } catch (Exception ignored) {
        }
    }

    private void handleProxyRequest(OutputStream out, String queryString, boolean headOnly) throws IOException {
        String targetUrl = extractQueryParam(queryString, "url");
        if (targetUrl == null || targetUrl.isEmpty()) {
            writeResponse(out, 400, "application/json; charset=utf-8",
                    "{\"error\":\"MISSING_URL\"}".getBytes(StandardCharsets.UTF_8), headOnly);
            return;
        }

        if (!isAllowedProxyUrl(targetUrl)) {
            writeResponse(out, 403, "application/json; charset=utf-8",
                    "{\"error\":\"FORBIDDEN_PROXY_HOST\"}".getBytes(StandardCharsets.UTF_8), headOnly);
            return;
        }

        HttpURLConnection conn = null;
        try {
            String currentUrl = targetUrl;
            int status = 502;
            for (int redirects = 0; redirects < 4; redirects++) {
                URL url = new URL(currentUrl);
                conn = (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(15000);
                conn.setRequestMethod("GET");
                conn.setRequestProperty("User-Agent",
                        "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36");
                conn.setRequestProperty("Accept", "application/json, text/plain, */*");
                conn.setRequestProperty("Accept-Language", "en-US,en;q=0.9");
                status = conn.getResponseCode();
                if (status == HttpURLConnection.HTTP_MOVED_TEMP
                        || status == HttpURLConnection.HTTP_MOVED_PERM
                        || status == HttpURLConnection.HTTP_SEE_OTHER
                        || status == 307
                        || status == 308) {
                    String location = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (location == null || !isAllowedProxyUrl(location)) {
                        writeResponse(out, 403, "application/json; charset=utf-8",
                                "{\"error\":\"FORBIDDEN_REDIRECT\"}".getBytes(StandardCharsets.UTF_8), headOnly);
                        return;
                    }
                    currentUrl = location;
                    continue;
                }
                break;
            }

            InputStream stream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            byte[] body = stream != null ? readAllBytes(stream) : new byte[0];
            String contentType = conn.getContentType();
            if (contentType == null || contentType.isEmpty()) {
                contentType = "application/json; charset=utf-8";
            }
            writeResponse(out, status, contentType, body, headOnly);
        } catch (Exception e) {
            String errJson = "{\"error\":\"PROXY_ERROR\",\"message\":\""
                    + escapeJson(e.getMessage() == null ? "Network error" : e.getMessage()) + "\"}";
            writeResponse(out, 502, "application/json; charset=utf-8",
                    errJson.getBytes(StandardCharsets.UTF_8), headOnly);
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private void serveStaticAsset(OutputStream out, String pathOnly, boolean headOnly) throws IOException {
        String cleanPath = pathOnly;
        if (cleanPath == null || cleanPath.isEmpty() || "/".equals(cleanPath)) {
            cleanPath = "/index.html";
        }
        // Prevent path traversal
        cleanPath = cleanPath.replace("..", "");
        if (cleanPath.startsWith("/")) {
            cleanPath = cleanPath.substring(1);
        }

        byte[] data = readAssetBytes(ASSET_ROOT + "/" + cleanPath);
        String resolvedPath = cleanPath;

        if (data == null) {
            // Do not serve SPA HTML for missing /api/* or /standalone-seed/* paths
            if (cleanPath.startsWith("api/") || cleanPath.startsWith("standalone-seed/")) {
                writeResponse(out, 404, "application/json; charset=utf-8",
                        "{\"error\":\"NOT_FOUND\"}".getBytes(StandardCharsets.UTF_8), headOnly);
                return;
            }
            // SPA client-side route fallback to index.html
            resolvedPath = "index.html";
            data = readAssetBytes(ASSET_ROOT + "/index.html");
            if (data == null) {
                writeResponse(out, 500, "text/plain; charset=utf-8",
                        "Missing bundled web assets".getBytes(StandardCharsets.UTF_8), headOnly);
                return;
            }
        }

        if ("index.html".equals(resolvedPath)) {
            String html = new String(data, StandardCharsets.UTF_8);
            String configScript = "<script>window.__FPL_EDGE_CONFIG__={isAndroidApk:true,defaultApiBaseUrl:\""
                    + escapeJson(defaultApiBaseUrl) + "\"};</script>";
            if (html.contains("</head>")) {
                html = html.replace("</head>", configScript + "</head>");
            } else {
                html = configScript + html;
            }
            data = html.getBytes(StandardCharsets.UTF_8);
        }

        writeResponse(out, 200, guessMimeType(resolvedPath), data, headOnly);
    }

    private byte[] readAssetBytes(String assetPath) {
        try (InputStream in = assets.open(assetPath)) {
            return readAllBytes(in);
        } catch (IOException e) {
            return null;
        }
    }

    private static byte[] readAllBytes(InputStream in) throws IOException {
        BufferedInputStream bis = new BufferedInputStream(in);
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        int n;
        while ((n = bis.read(chunk)) != -1) {
            buffer.write(chunk, 0, n);
        }
        return buffer.toByteArray();
    }

    private static void writeResponse(
            OutputStream out,
            int status,
            String contentType,
            byte[] body,
            boolean headOnly
    ) throws IOException {
        String reason = status == 200 ? "OK"
                : status == 204 ? "No Content"
                : status == 400 ? "Bad Request"
                : status == 403 ? "Forbidden"
                : status == 404 ? "Not Found"
                : "Error";
        String headers = "HTTP/1.1 " + status + " " + reason + "\r\n"
                + "Content-Type: " + contentType + "\r\n"
                + "Content-Length: " + body.length + "\r\n"
                + "Access-Control-Allow-Origin: *\r\n"
                + "Access-Control-Allow-Methods: GET,POST,OPTIONS\r\n"
                + "Access-Control-Allow-Headers: Content-Type, Authorization\r\n"
                + "Cross-Origin-Opener-Policy: same-origin-allow-popups\r\n"
                + "Cache-Control: no-cache\r\n"
                + "Connection: close\r\n\r\n";
        out.write(headers.getBytes(StandardCharsets.US_ASCII));
        if (!headOnly && body.length > 0) {
            out.write(body);
        }
        out.flush();
    }

    private static String extractQueryParam(String query, String key) {
        if (query == null || query.isEmpty()) return null;
        for (String pair : query.split("&")) {
            int eq = pair.indexOf('=');
            if (eq <= 0) continue;
            try {
                String k = URLDecoder.decode(pair.substring(0, eq), "UTF-8");
                if (key.equals(k)) {
                    return URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                }
            } catch (Exception ignored) {
            }
        }
        return null;
    }

    private static boolean isAllowedProxyUrl(String rawUrl) {
        try {
            URI uri = new URI(rawUrl);
            if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
            String host = uri.getHost();
            return host != null && PROXY_ALLOWED_HOSTS.contains(host.toLowerCase(Locale.US));
        } catch (Exception e) {
            return false;
        }
    }

    private static String guessMimeType(String path) {
        String lower = path.toLowerCase(Locale.US);
        if (lower.endsWith(".html")) return "text/html; charset=utf-8";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript; charset=utf-8";
        if (lower.endsWith(".css")) return "text/css; charset=utf-8";
        if (lower.endsWith(".json")) return "application/json; charset=utf-8";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".woff2")) return "font/woff2";
        return "application/octet-stream";
    }

    private static String escapeJson(String s) {
        return s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", " ").replace("\r", " ");
    }
}
