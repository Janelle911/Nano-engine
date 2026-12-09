package com.nanoengine.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.Settings;
import android.util.Log;
import android.webkit.ConsoleMessage;
import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

public class MainActivity extends Activity {
    private static final int REQ_FILE = 1;
    private static final int REQ_STORAGE = 2;
    private WebView webView;
    private LocalServer server;
    private ValueCallback<Uri[]> fileCallback;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        webView = new WebView(this);
        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setAllowFileAccess(true);
        ws.setAllowFileAccessFromFileURLs(true);
        ws.setAllowUniversalAccessFromFileURLs(true);
        ws.setMediaPlaybackRequiresUserGesture(false);
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                try {
                    startActivityForResult(params.createIntent(), REQ_FILE);
                    return true;
                } catch (Exception e) {
                    fileCallback = null;
                    return false;
                }
            }
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                Log.d("NanoWeb", m.message());
                return true;
            }
        });
        webView.addJavascriptInterface(new NativeBridge(this), "NanoNative");
        applyOrientation();
        seedBundledProject();
        seedSampleProjects();
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                String host = u.getHost();
                // Giu moi dieu huong noi bo (home <-> editor) trong WebView; link ngoai mo trinh duyet.
                if ("127.0.0.1".equals(host) || "localhost".equals(host) || "file".equals(u.getScheme())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception ignored) {}
                return true;
            }
        });
        setContentView(webView);
        try {
            server = new LocalServer(getAssets(), NativeBridge.storageRoot(this));
            server.start();
            // Chi mo thang game neu CHINH APK nay co project bundled
            // (khong dua vao bo nho dung chung, vi project "bundled" co the
            // con sot lai tu APK game khac da cai truoc do).
            boolean hasBundled = assetExists("bundled-project/scene.json");
            webView.loadUrl("http://127.0.0.1:" + server.getPort() + (hasBundled ? "/play.html?project=bundled" : "/home.html"));
        } catch (Exception e) {
            Log.e("NanoEngine", "local server failed, fallback to file://", e);
            webView.loadUrl("file:///android_asset/index.html");
        }
        requestStorageAccess();
    }

    private void requestStorageAccess() {
        if (Build.VERSION.SDK_INT >= 30) {
            if (!Environment.isExternalStorageManager()) {
                try {
                    startActivity(new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + getPackageName())));
                } catch (Exception e) {
                    startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));
                }
            }
        } else if (Build.VERSION.SDK_INT >= 23 && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQ_STORAGE);
        }
    }

    private boolean assetExists(String name) {
        try {
            java.io.InputStream in = getAssets().open(name);
            in.close();
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /** Huong man hinh do luc build APK quyet dinh (assets/bundled-project/orientation.txt). */
    private void applyOrientation() {
        try {
            java.io.InputStream in = getAssets().open("bundled-project/orientation.txt");
            String s = new String(LocalServer.readAll(in), "UTF-8").trim();
            in.close();
            if ("landscape".equals(s)) setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            else if ("portrait".equals(s)) setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
        } catch (Exception ignored) {}
    }

    /** APK da dong goi project: noi dung trong APK phai thang project "bundled" cu trong bo nho. */
    private void seedBundledProject() {
        try {
            // NanoEngine app khong co bundled-project: tuyet doi khong dung toi project nguoi dung.
            if (!assetExists("bundled-project/scene.json")) return;

            File dest = new File(new File(NativeBridge.storageRoot(this), "projects"), "bundled");
            // Cac game project build dung chung package com.nano.test + ten bundled.
            // Neu khong don bundled cu, game nay se mo project khac con sot lai / ban truoc.
            // Chi xoa rieng projects/bundled da seed, khong dung project khac trong bo nho.
            deleteTree(dest);
            if (!dest.mkdirs() && !dest.isDirectory()) throw new IOException("Khong tao duoc " + dest);
            copyAssetTree("bundled-project", dest);
        } catch (Exception e) {
            android.util.Log.w("NanoEngine", "seed bundled project failed", e);
        }
    }

    /** Xoa cay file/directory; khong follow symlink. */
    private static boolean deleteTree(File f) {
        if (f == null) return false;
        // Kiem tra symlink TRUOC exists/isDirectory: khong xoa noi dung trong symlink target.
        if (java.nio.file.Files.isSymbolicLink(f.toPath())) return f.delete();
        if (!f.exists()) return false;
        if (f.isDirectory()) {
            File[] kids = f.listFiles();
            if (kids != null) for (File k : kids) deleteTree(k);
        }
        return f.delete();
    }

    /** Lan dau mo app: chep cac project mau (assets/sample-projects) vao bo nho. */
    private void seedSampleProjects() {
        try {
            File projectsRoot = new File(NativeBridge.storageRoot(this), "projects");
            String[] existing = projectsRoot.list();
            if (existing != null) {
                for (String name : existing) {
                    if (new File(new File(projectsRoot, name), "scene.json").exists()) return;
                }
            }
            String[] samples = getAssets().list("sample-projects");
            if (samples == null || samples.length == 0) return;
            projectsRoot.mkdirs();
            for (String s : samples) copyAssetTree("sample-projects/" + s, new File(projectsRoot, s));
        } catch (Exception e) {
            android.util.Log.w("NanoEngine", "seed sample projects failed", e);
        }
    }

    private void copyAssetTree(String src, File dst) throws Exception {
        String[] kids = getAssets().list(src);
        if (kids == null || kids.length == 0) {
            InputStream in = getAssets().open(src);
            OutputStream out = new FileOutputStream(dst);
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            in.close();
            out.close();
            return;
        }
        dst.mkdirs();
        for (String kid : kids) copyAssetTree(src + "/" + kid, new File(dst, kid));
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req == REQ_FILE) {
            if (fileCallback == null) return;
            Uri[] results = null;
            if (res == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    int count = data.getClipData().getItemCount();
                    results = new Uri[count];
                    for (int i = 0; i < count; i++) results[i] = data.getClipData().getItemAt(i).getUri();
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            fileCallback.onReceiveValue(results);
            fileCallback = null;
        } else {
            super.onActivityResult(req, res, data);
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (server != null) server.stop();
        if (webView != null) webView.destroy();
        super.onDestroy();
    }
}
