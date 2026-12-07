package com.nanoengine.app;

import android.content.res.AssetManager;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;

/** May chu HTTP nho phuc vu assets cua APK + file asset cua project tren dia. */
public class LocalServer {
    private final AssetManager assets;
    private final File storageRoot;
    private final ServerSocket socket;
    private Thread thread;

    public LocalServer(AssetManager assets, File storageRoot) throws IOException {
        this.assets = assets;
        this.storageRoot = storageRoot;
        // Port co dinh de origin (http://127.0.0.1:<port>) on dinh giua cac lan mo app:
        // localStorage (save game, cache editor, node LocalGet/Set) duoc tinh theo origin.
        ServerSocket bound = null;
        for (int port = 18080; port <= 18089 && bound == null; port++) {
            try { bound = new ServerSocket(port, 8, InetAddress.getByName("127.0.0.1")); }
            catch (IOException ignored) {}
        }
        this.socket = bound != null ? bound : new ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"));
    }

    public int getPort() { return socket.getLocalPort(); }

    public void start() {
        thread = new Thread(new Runnable() {
            @Override public void run() { loop(); }
        }, "nano-http");
        thread.setDaemon(true);
        thread.start();
    }

    public void stop() {
        try { socket.close(); } catch (Exception ignored) {}
    }

    private void loop() {
        while (!socket.isClosed()) {
            try (Socket client = socket.accept()) {
                handle(client);
            } catch (Exception e) {
                if (!socket.isClosed()) e.printStackTrace();
            }
        }
    }

    private void handle(Socket client) throws IOException {
        BufferedReader in = new BufferedReader(new InputStreamReader(client.getInputStream()));
        String line = in.readLine();
        if (line == null) return;
        String[] parts = line.split(" ");
        String path = parts.length > 1 ? parts[1] : "/";
        int q = path.indexOf('?');
        if (q >= 0) path = path.substring(0, q);
        path = URLDecoder.decode(path, "UTF-8");

        byte[] data = null;
        String type = "application/octet-stream";
        if (path.startsWith("/api/assets/")) {
            String[] seg = path.substring("/api/assets/".length()).split("/", 2);
            if (seg.length == 2) {
                File assets = new File(new File(storageRoot, seg[0]), "assets");
                File f = new File(assets, seg[1]);
                if (f.isFile() && f.getCanonicalPath().startsWith(assets.getCanonicalPath())) {
                    data = readAll(new FileInputStream(f));
                    type = mime(seg[1]);
                }
            }
        } else {
            String rel = path.equals("/") ? "home.html" : path.substring(1);
            try {
                data = readAll(assets.open(rel));
                type = mime(rel);
            } catch (IOException e) {
                data = null;
            }
        }

        OutputStream out = client.getOutputStream();
        if (data == null) {
            byte[] msg = "Not found".getBytes("UTF-8");
            out.write(("HTTP/1.1 404 Not Found\r\nContent-Type: text/plain\r\nContent-Length: " + msg.length + "\r\n\r\n").getBytes("UTF-8"));
            out.write(msg);
        } else {
            out.write(("HTTP/1.1 200 OK\r\nContent-Type: " + type + "\r\nContent-Length: " + data.length
                    + "\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\n\r\n").getBytes("UTF-8"));
            out.write(data);
        }
        out.flush();
    }

    static byte[] readAll(InputStream in) throws IOException {
        try (InputStream src = in) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = src.read(buf)) > 0) bos.write(buf, 0, n);
            return bos.toByteArray();
        }
    }

    static String mime(String name) {
        String n = name.toLowerCase();
        if (n.endsWith(".html")) return "text/html; charset=utf-8";
        if (n.endsWith(".css")) return "text/css; charset=utf-8";
        if (n.endsWith(".js") || n.endsWith(".mjs")) return "text/javascript; charset=utf-8";
        if (n.endsWith(".json")) return "application/json; charset=utf-8";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
        if (n.endsWith(".svg")) return "image/svg+xml";
        if (n.endsWith(".wasm")) return "application/wasm";
        if (n.endsWith(".mp3")) return "audio/mpeg";
        if (n.endsWith(".wav")) return "audio/wav";
        if (n.endsWith(".ogg")) return "audio/ogg";
        return "application/octet-stream";
    }
}
