package com.nanoengine.app;

import android.content.Context;
import android.media.MediaPlayer;
import android.media.PlaybackParams;
import android.os.Build;
import android.os.Environment;
import android.util.Base64;
import android.webkit.JavascriptInterface;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Cau noi JavaScript <-> native. Project duoc luu o thu muc cong khai
 * Documents/NanoEngine (khong phai /data) khi co quyen, neu khong thi
 * dung thu muc rieng cua app.
 */
public class NativeBridge {
    private final Context ctx;
    private static final ExecutorService APK_POOL = Executors.newSingleThreadExecutor();
    private static final Map<String, JSONObject> APK_JOBS = new ConcurrentHashMap<>();
    private final Map<String, MediaPlayer> soundPlayers = new ConcurrentHashMap<>();

    public NativeBridge(Context ctx) { this.ctx = ctx; }

    public static File storageRoot(Context ctx) {
        if (hasAllFiles()) {
            File docs = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS);
            return new File(docs, "NanoEngine");
        }
        return new File(ctx.getExternalFilesDir(null), "NanoEngine");
    }

    public static boolean hasAllFiles() {
        if (Build.VERSION.SDK_INT >= 30) return Environment.isExternalStorageManager();
        return true;
    }

    private File projectsDir() {
        File f = new File(storageRoot(ctx), "projects");
        f.mkdirs();
        return f;
    }

    private File projectDir(String id) {
        if (id == null || !id.matches("[A-Za-z0-9_-]{1,64}")) throw new IllegalArgumentException("invalid id");
        return new File(projectsDir(), id);
    }

    @JavascriptInterface
    public String storagePath() { return storageRoot(ctx).getAbsolutePath(); }

    @JavascriptInterface
    public boolean hasStoragePermission() { return hasAllFiles(); }

    @JavascriptInterface
    public String listProjects() {
        List<String> names = new ArrayList<>();
        File[] kids = projectsDir().listFiles();
        if (kids != null) for (File f : kids) if (f.isDirectory() && new File(f, "scene.json").isFile()) names.add(f.getName());
        Collections.sort(names);
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < names.size(); i++) {
            String n = names.get(i);
            File st = new File(new File(projectsDir(), n), "scene.json");
            if (i > 0) sb.append(',');
            sb.append("{\"id\":\"").append(esc(n)).append("\",\"updated\":").append(st.lastModified()).append('}');
        }
        return sb.append(']').toString();
    }

    @JavascriptInterface
    public String readProject(String id) {
        try {
            File f = new File(projectDir(id), "scene.json");
            if (!f.isFile()) return null;
            return new String(LocalServer.readAll(new FileInputStream(f)), "UTF-8");
        } catch (Exception e) { return null; }
    }

    @JavascriptInterface
    public boolean writeProject(String id, String json) {
        try {
            File d = projectDir(id);
            d.mkdirs();
            new File(d, "assets").mkdirs();
            OutputStream out = new FileOutputStream(new File(d, "scene.json"));
            out.write(json.getBytes("UTF-8"));
            out.close();
            return true;
        } catch (Exception e) { return false; }
    }

    @JavascriptInterface
    public boolean createProject(String id) {
        try {
            File d = projectDir(id);
            return d.mkdirs() || d.isDirectory();
        } catch (Exception e) { return false; }
    }

    @JavascriptInterface
    public boolean deleteProject(String id) {
        try { return deleteRec(projectDir(id)); } catch (Exception e) { return false; }
    }

    private File assetTarget(String id, String dir, String name) throws Exception {
        File root = new File(projectDir(id), "assets");
        root.mkdirs();
        File target = new File(root, dir == null || dir.isEmpty() ? name : dir + "/" + name);
        String rootPath = root.getCanonicalPath();
        String targetPath = target.getCanonicalPath();
        if (!targetPath.equals(rootPath) && !targetPath.startsWith(rootPath + File.separator)) throw new IllegalArgumentException("forbidden");
        return target;
    }

    @JavascriptInterface
    public boolean writeAsset(String id, String dir, String name, String base64) {
        try {
            if (name == null || !name.matches("[A-Za-z0-9._ -]{1,120}")) return false;
            File target = assetTarget(id, dir, name);
            target.getParentFile().mkdirs();
            OutputStream out = new FileOutputStream(target);
            out.write(Base64.decode(base64, Base64.DEFAULT));
            out.close();
            return true;
        } catch (Exception e) { return false; }
    }

    @JavascriptInterface
    public String listAssets(String id, String dir) {
        try {
            File root = new File(projectDir(id), "assets");
            File target = dir == null || dir.isEmpty() ? root : new File(root, dir);
            String rootPath = root.getCanonicalPath();
            String targetPath = target.getCanonicalPath();
            if (!targetPath.equals(rootPath) && !targetPath.startsWith(rootPath + File.separator)) return "[]";
            if (!target.isDirectory()) return "[]";
            File[] kids = target.listFiles();
            if (kids == null) return "[]";
            java.util.Arrays.sort(kids, new java.util.Comparator<File>() {
                @Override public int compare(File a, File b) {
                    if (a.isDirectory() != b.isDirectory()) return a.isDirectory() ? -1 : 1;
                    return a.getName().compareToIgnoreCase(b.getName());
                }
            });
            StringBuilder sb = new StringBuilder("[");
            for (int i = 0; i < kids.length; i++) {
                File f = kids[i];
                if (i > 0) sb.append(',');
                sb.append("{\"name\":\"").append(esc(f.getName())).append("\",\"type\":\"")
                  .append(f.isDirectory() ? "folder" : "file").append("\",\"size\":").append(f.isDirectory() ? 0 : f.length())
                  .append(",\"updated\":").append(f.lastModified()).append('}');
            }
            return sb.append(']').toString();
        } catch (Exception e) { return "[]"; }
    }

    @JavascriptInterface
    public boolean makeFolder(String id, String dir, String name) {
        try {
            File target = assetTarget(id, dir, name);
            return target.mkdirs() || target.isDirectory();
        } catch (Exception e) { return false; }
    }

    @JavascriptInterface
    public boolean deleteAsset(String id, String path) {
        try {
            File root = new File(projectDir(id), "assets");
            File target = new File(root, path);
            String rootPath = root.getCanonicalPath();
            if (!target.getCanonicalPath().startsWith(rootPath + File.separator)) return false;
            return deleteRec(target);
        } catch (Exception e) { return false; }
    }

    @JavascriptInterface
    public String buildZip(String id) {
        try {
            File d = projectDir(id);
            File out = new File(new File(d, "build"), id + "-" + System.currentTimeMillis() + ".zip");
            out.getParentFile().mkdirs();
            ZipOutputStream zos = new ZipOutputStream(new FileOutputStream(out));
            addToZip(zos, d, d, out);
            zos.close();
            return out.getName();
        } catch (Exception e) { return null; }
    }

    private File fsTarget(String id, String relPath) throws Exception {
        File root = projectDir(id);
        File target = new File(root, relPath == null ? "" : relPath);
        String rootPath = root.getCanonicalPath();
        String targetPath = target.getCanonicalPath();
        if (!targetPath.equals(rootPath) && !targetPath.startsWith(rootPath + File.separator)) throw new IllegalArgumentException("forbidden");
        return target;
    }

    @JavascriptInterface
    public String fsList(String id, String relPath) {
        try {
            File target = fsTarget(id, relPath);
            if (!target.isDirectory()) return "[]";
            File[] kids = target.listFiles();
            if (kids == null) return "[]";
            StringBuilder sb = new StringBuilder("[");
            for (int i = 0; i < kids.length; i++) {
                File f = kids[i];
                if (i > 0) sb.append(',');
                sb.append("{\"name\":\"").append(esc(f.getName())).append("\",\"type\":\"")
                  .append(f.isDirectory() ? "folder" : "file").append("\",\"size\":").append(f.isDirectory() ? 0 : f.length()).append('}');
            }
            return sb.append(']').toString();
        } catch (Exception e) { return "[]"; }
    }

    @JavascriptInterface
    public String fsRead(String id, String relPath) {
        try {
            File f = fsTarget(id, relPath);
            if (!f.isFile()) return null;
            return new String(LocalServer.readAll(new FileInputStream(f)), "UTF-8");
        } catch (Exception e) { return null; }
    }

    @JavascriptInterface
    public boolean fsWrite(String id, String relPath, String text) {
        try {
            File f = fsTarget(id, relPath);
            f.getParentFile().mkdirs();
            OutputStream out = new FileOutputStream(f);
            out.write(text.getBytes("UTF-8"));
            out.close();
            return true;
        } catch (Exception e) { return false; }
    }

    @JavascriptInterface
    public boolean fsExists(String id, String relPath) {
        try { return fsTarget(id, relPath).exists(); } catch (Exception e) { return false; }
    }

    @JavascriptInterface
    public boolean fsDelete(String id, String relPath) {
        try { return deleteRec(fsTarget(id, relPath)); } catch (Exception e) { return false; }
    }

    private static void addToZip(ZipOutputStream zos, File base, File cur, File exclude) throws Exception {
        File[] kids = cur.listFiles();
        if (kids == null) return;
        for (File f : kids) {
            if (f.equals(exclude)) continue;
            String rel = base.toURI().relativize(f.toURI()).getPath();
            if (f.isDirectory()) addToZip(zos, base, f, exclude);
            else {
                zos.putNextEntry(new ZipEntry(rel));
                FileInputStream in = new FileInputStream(f);
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) zos.write(buf, 0, n);
                in.close();
                zos.closeEntry();
            }
        }
    }

    private static boolean deleteRec(File f) {
        if (f == null || !f.exists()) return false;
        if (f.isDirectory()) {
            File[] kids = f.listFiles();
            if (kids != null) for (File k : kids) deleteRec(k);
        }
        return f.delete();
    }

    /* ---------------- Build APK trong app (apksig, khong can build-tools) ---------------- */

    @JavascriptInterface
    public String startApkBuild(final String projectId, final String orientation) {
        final String jobId = "apk" + System.currentTimeMillis();
        final JSONObject job = new JSONObject();
        try {
            job.put("percent", 0);
            job.put("stage", "Bắt đầu…");
            job.put("done", false);
            job.put("log", new JSONArray());
        } catch (Exception ignored) {}
        APK_JOBS.put(jobId, job);

        APK_POOL.submit(new Runnable() {
            @Override
            public void run() {
                try {
                    buildApkJob(projectId, orientation, job);
                    synchronized (job) {
                        job.put("done", true);
                        job.put("percent", 100);
                        job.put("stage", "Hoàn tất");
                    }
                } catch (Throwable e) {
                    synchronized (job) {
                        try {
                            job.put("done", true);
                            job.put("stage", "Lỗi");
                            job.put("error", String.valueOf(e.getMessage() != null ? e.getMessage() : e));
                        } catch (Exception ignored) {}
                    }
                }
            }
        });
        return jobId;
    }

    @JavascriptInterface
    public String getApkBuildStatus(String jobId) {
        JSONObject job = APK_JOBS.get(jobId);
        if (job == null) return "{\"done\":true,\"error\":\"job not found\"}";
        synchronized (job) { return job.toString(); }
    }

    private void buildApkJob(String projectId, String orientation, JSONObject job) throws Exception {
        File proj = projectDir(projectId);
        File sceneFile = new File(proj, "scene.json");
        if (!sceneFile.isFile()) throw new IOException("Project không tồn tại");
        if (!hasAllFiles()) throw new IOException("Chưa có quyền truy cập bộ nhớ (MANAGE_EXTERNAL_STORAGE)");

        String text = new String(LocalServer.readAll(new FileInputStream(sceneFile)), "UTF-8");
        JSONObject scene = new JSONObject(text);

        text = text.replace("/api/assets/" + projectId + "/", "/api/assets/bundled/");

        File keystore = ensureKeystore();
        File outDir = new File(proj, "build");
        String name = projectId + "-" + System.currentTimeMillis() + ".apk";
        File out = new File(outDir, name);

        ApkBuilder.Result r = ApkBuilder.build(
                ensureTemplate(),
                text.getBytes("UTF-8"),
                new File(proj, "assets"),
                "portrait".equals(orientation) ? "portrait" : "landscape",
                keystore, "android", "androiddebugkey", "android",
                out,
                new ApkBuilder.Progress() {
                    @Override
                    public void onProgress(int percent, String stage) {
                        synchronized (job) {
                            try {
                                job.put("percent", percent);
                                job.put("stage", stage);
                                JSONArray log = job.optJSONArray("log");
                                if (log == null) { log = new JSONArray(); job.put("log", log); }
                                log.put(percent + "% " + stage);
                            } catch (Exception ignored) {}
                        }
                    }
                });

        synchronized (job) {
            job.put("apkName", name);
            job.put("path", out.getAbsolutePath());
            job.put("size", r.size);
        }
    }

    /* ---------------- Build web standalone trong app (khong can Node) ---------------- */

    private static final Map<String, JSONObject> WEB_JOBS = new ConcurrentHashMap<>();

    @JavascriptInterface
    public String startWebBuild(final String projectId) {
        final String jobId = "web" + System.currentTimeMillis();
        final JSONObject job = new JSONObject();
        try {
            job.put("percent", 0);
            job.put("stage", "Bắt đầu…");
            job.put("done", false);
            job.put("log", new JSONArray());
        } catch (Exception ignored) {}
        WEB_JOBS.put(jobId, job);
        APK_POOL.submit(new Runnable() {
            @Override
            public void run() {
                try {
                    buildWebJob(projectId, job);
                    synchronized (job) {
                        job.put("done", true);
                        job.put("percent", 100);
                        job.put("stage", "Hoàn tất");
                    }
                } catch (Throwable e) {
                    synchronized (job) {
                        try {
                            job.put("done", true);
                            job.put("stage", "Lỗi");
                            job.put("error", String.valueOf(e.getMessage() != null ? e.getMessage() : e));
                        } catch (Exception ignored) {}
                    }
                }
            }
        });
        return jobId;
    }

    @JavascriptInterface
    public String getWebBuildStatus(String jobId) {
        JSONObject job = WEB_JOBS.get(jobId);
        if (job == null) return "{\"done\":true,\"error\":\"job not found\"}";
        synchronized (job) { return job.toString(); }
    }

    private void buildWebJob(String projectId, JSONObject job) throws Exception {
        File proj = projectDir(projectId);
        File sceneFile = new File(proj, "scene.json");
        if (!sceneFile.isFile()) throw new IOException("Project không tồn tại");
        if (!hasAllFiles()) throw new IOException("Chưa có quyền truy cập bộ nhớ (MANAGE_EXTERNAL_STORAGE)");

        String text = new String(LocalServer.readAll(new FileInputStream(sceneFile)), "UTF-8");
        JSONObject scene = new JSONObject(text);
        JSONObject meta = scene.optJSONObject("_meta");
        boolean isPhaser = meta != null && "phaser".equals(meta.optString("mode"));

        webProgress(job, 10, "Chuẩn bị…");

        File out = new File(proj, "Game");
        deleteRec(out);
        File assetsOut = new File(out, "assets");
        File jsOut = new File(new File(out, "js"), "vendor");
        if (!assetsOut.mkdirs() && !assetsOut.isDirectory()) throw new IOException("Không tạo được thư mục Game");
        jsOut.mkdirs();

        String indexHtml = new String(LocalServer.readAll(ctx.getAssets().open("web-player/index.html")), "UTF-8");
        if (!isPhaser) indexHtml = indexHtml.replace("<script src=\"./js/vendor/phaser.min.js\"></script>\n", "");
        writeText(new File(out, "index.html"), indexHtml);
        copyAsset(isPhaser ? "web-player/runtime.js" : "web-player/runtime-native.js", new File(new File(out, "js"), "runtime.js"));
        if (isPhaser) copyAsset("js/vendor/phaser.min.js", new File(jsOut, "phaser.min.js"));
        webProgress(job, 35, "Đã copy runtime");

        String rewritten = text.replace("/api/assets/" + projectId + "/", "./assets/");
        writeText(new File(out, "scene.json"), rewritten);
        JSONObject sceneOut = new JSONObject(rewritten);
        writeText(new File(new File(out, "js"), "scene-data.js"), "window.__SCENE_DATA = " + sceneOut.toString() + ";\n");
        webProgress(job, 55, "Đã đóng gói scene");

        File srcAssets = new File(proj, "assets");
        if (srcAssets.isDirectory()) copyTree(srcAssets, assetsOut);
        webProgress(job, 95, "Đã copy assets");

        synchronized (job) { job.put("path", out.getAbsolutePath()); }
    }

    private static void webProgress(JSONObject job, int percent, String stage) {
        synchronized (job) {
            try {
                job.put("percent", percent);
                job.put("stage", stage);
                JSONArray log = job.optJSONArray("log");
                if (log == null) { log = new JSONArray(); job.put("log", log); }
                log.put(percent + "% " + stage);
            } catch (Exception ignored) {}
        }
    }

    private void copyAsset(String name, File dst) throws IOException {
        File parent = dst.getParentFile();
        if (parent != null) parent.mkdirs();
        java.io.InputStream in = ctx.getAssets().open(name);
        FileOutputStream out = new FileOutputStream(dst);
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        in.close();
        out.close();
    }

    private static void writeText(File f, String text) throws IOException {
        File parent = f.getParentFile();
        if (parent != null) parent.mkdirs();
        FileOutputStream out = new FileOutputStream(f);
        out.write(text.getBytes("UTF-8"));
        out.close();
    }

    private void copyTree(File src, File dst) throws IOException {
        File[] kids = src.listFiles();
        if (kids == null) return;
        if (!dst.exists() && !dst.mkdirs()) throw new IOException("Không tạo được " + dst);
        for (File k : kids) {
            File d = new File(dst, k.getName());
            if (k.isDirectory()) copyTree(k, d);
            else {
                FileInputStream in = new FileInputStream(k);
                FileOutputStream out = new FileOutputStream(d);
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                in.close();
                out.close();
            }
        }
    }

    /* ---------------- Native sound (MediaPlayer, goi thang tu JS) ---------------- */

    @JavascriptInterface
    public synchronized boolean playSound(String voiceId, String url, double volume, double rate, boolean loop) {
        try {
            File f = resolveSoundFile(url);
            if (f == null) return false;
            stopSoundInternal(voiceId);
            MediaPlayer mp = new MediaPlayer();
            mp.setDataSource(f.getAbsolutePath());
            mp.setLooping(loop);
            float v = (float) Math.max(0, Math.min(1, volume));
            mp.setVolume(v, v);
            final String vid = voiceId;
            mp.setOnCompletionListener(new MediaPlayer.OnCompletionListener() {
                @Override public void onCompletion(MediaPlayer p) {
                    soundPlayers.remove(vid);
                    try { p.release(); } catch (Exception ignored) {}
                }
            });
            mp.prepare();
            if (rate != 1.0) {
                try { mp.setPlaybackParams(new PlaybackParams().setSpeed((float) rate)); } catch (Exception ignored) {}
            }
            mp.start();
            soundPlayers.put(voiceId, mp);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    @JavascriptInterface
    public synchronized boolean stopSound(String voiceId) {
        return stopSoundInternal(voiceId);
    }

    private boolean stopSoundInternal(String voiceId) {
        MediaPlayer mp = soundPlayers.remove(voiceId);
        if (mp == null) return false;
        try { mp.stop(); } catch (Exception ignored) {}
        try { mp.release(); } catch (Exception ignored) {}
        return true;
    }

    @JavascriptInterface
    public synchronized boolean stopAllSounds() {
        for (String id : new ArrayList<>(soundPlayers.keySet())) stopSoundInternal(id);
        return true;
    }

    @JavascriptInterface
    public synchronized boolean setSoundVolume(String voiceId, double volume) {
        MediaPlayer mp = soundPlayers.get(voiceId);
        if (mp == null) return false;
        float v = (float) Math.max(0, Math.min(1, volume));
        mp.setVolume(v, v);
        return true;
    }

    @JavascriptInterface
    public synchronized boolean setSoundRate(String voiceId, double rate) {
        MediaPlayer mp = soundPlayers.get(voiceId);
        if (mp == null) return false;
        try {
            mp.setPlaybackParams(new PlaybackParams().setSpeed((float) rate));
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private File resolveSoundFile(String url) {
        if (url == null) return null;
        try {
            String u = url.trim();
            int apiIdx = u.indexOf("/api/assets/");
            if (apiIdx > 0) u = u.substring(apiIdx);
            if (u.startsWith("/api/assets/")) {
                String rest = u.substring("/api/assets/".length());
                int slash = rest.indexOf('/');
                if (slash <= 0) return null;
                String id = java.net.URLDecoder.decode(rest.substring(0, slash), "UTF-8");
                String rel = java.net.URLDecoder.decode(rest.substring(slash + 1), "UTF-8");
                File base = new File(projectDir(id), "assets");
                File f = new File(base, rel).getCanonicalFile();
                String bp = base.getCanonicalPath();
                if (!f.getPath().equals(bp) && !f.getPath().startsWith(bp + File.separator)) return null;
                return f.isFile() ? f : null;
            }
            if (u.startsWith("file://")) u = u.substring("file://".length());
            File f = new File(u);
            if (!f.isAbsolute()) {
                String rel = u.startsWith("./") ? u.substring(2) : u;
                if (rel.startsWith("assets/")) rel = rel.substring("assets/".length());
                f = new File(new File(projectDir("bundled"), "assets"), rel);
            }
            return f.isFile() ? f : null;
        } catch (Exception e) {
            return null;
        }
    }

    private File ensureTemplate() throws IOException {
        File f = new File(ctx.getCacheDir(), "nanoengine-template.apk");
        java.io.InputStream in = ctx.getAssets().open("template.apk");
        FileOutputStream out = new FileOutputStream(f);
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        in.close();
        out.close();
        return f;
    }

    private File ensureKeystore() throws IOException {
        File f = new File(ctx.getCacheDir(), "nanoengine-debug.keystore");
        if (f.isFile() && f.length() > 0) return f;
        java.io.InputStream in = ctx.getAssets().open("debug.keystore");
        FileOutputStream out = new FileOutputStream(f);
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        in.close();
        out.close();
        return f;
    }

    private static String esc(String v) {
        return v.replace("\\", "\\\\").replace("\"", "\\\"");
    }
}
