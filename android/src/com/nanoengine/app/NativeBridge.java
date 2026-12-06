package com.nanoengine.app;

import android.content.Context;
import android.os.Build;
import android.os.Environment;
import android.util.Base64;
import android.webkit.JavascriptInterface;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * Cau noi JavaScript <-> native. Project duoc luu o thu muc cong khai
 * Documents/NanoEngine (khong phai /data) khi co quyen, neu khong thi
 * dung thu muc rieng cua app.
 */
public class NativeBridge {
    private final Context ctx;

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

    private static String esc(String v) {
        return v.replace("\\", "\\\\").replace("\"", "\\\"");
    }
}
