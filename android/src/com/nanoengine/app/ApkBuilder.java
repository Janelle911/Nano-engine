package com.nanoengine.app;

import com.android.apksig.ApkSigner;

import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.cert.Certificate;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.zip.CRC32;
import java.util.zip.Deflater;

/**
 * Tao APK tu chinh APK dang chay (template) + project, khong can
 * aapt2/javac/d8/Node:
 *
 * 1. Giu nguyen vung data cu (offset tung entry khong doi => resources.arsc
 *    van aligned), bo META-INF va APK Signing Block cu.
 * 2. Append assets/bundled-project/{scene.json,assets/...} (deflate).
 * 3. Viet lai central directory + EOCD.
 * 4. Ky lai v2/v3 bang apksig (Google, Java thuan).
 */
public final class ApkBuilder {
    public interface Progress { void onProgress(int percent, String stage); }

    public static final class Result {
        public final File apk;
        public final long size;
        Result(File apk) { this.apk = apk; this.size = apk.length(); }
    }

    private static final int EOCD_SIG = 0x06054b50;
    private static final int CD_SIG = 0x02014b50;
    private static final int LOC_SIG = 0x04034b50;
    private static final byte[] SIG_BLOCK_MAGIC = "APK Sig Block 42".getBytes();

    private ApkBuilder() {}

    public static Result build(File templateApk, byte[] sceneJson, File projectAssetsDir, String orientation,
                               File keystoreFile, String storePass, String keyAlias, String keyPass,
                               File outApk, Progress cb) throws Exception {
        if (cb == null) cb = new Progress() { public void onProgress(int p, String s) {} };
        File parent = outApk.getParentFile();
        if (parent != null) parent.mkdirs();
        File unsigned = new File(parent, outApk.getName() + ".unsigned");

        cb.onProgress(5, "Đọc template…");
        byte[] tpl = readAll(templateApk);
        int eocd = findEocd(tpl);
        if (eocd < 0) throw new IOException("Template APK không hợp lệ (thiếu EOCD)");
        long cdOffset = u32(tpl, eocd + 16);
        int total = u16(tpl, eocd + 10);
        if (cdOffset > tpl.length) throw new IOException("Template APK hỏng");

        // Bo APK Signing Block (v2/v3) neu co: nam ngay truoc central directory.
        int dataEnd = (int) cdOffset;
        if (cdOffset >= 24 && matches(tpl, (int) cdOffset - 16, SIG_BLOCK_MAGIC)) {
            long blockSize = u64(tpl, (int) cdOffset - 24);
            long start = cdOffset - blockSize - 8;
            if (start >= 0 && start < cdOffset) dataEnd = (int) start;
        }

        // Doc central directory, giu entry khong bi thay.
        cb.onProgress(15, "Đọc danh sách file…");
        List<byte[]> keptCd = new ArrayList<>();
        int off = (int) cdOffset;
        for (int i = 0; i < total; i++) {
            if (u32(tpl, off) != CD_SIG) throw new IOException("Central directory hỏng");
            int nameLen = u16(tpl, off + 28);
            int extraLen = u16(tpl, off + 30);
            int commentLen = u16(tpl, off + 32);
            int recLen = 46 + nameLen + extraLen + commentLen;
            String name = new String(tpl, off + 46, nameLen, "UTF-8");
            boolean drop = name.startsWith("META-INF/")
                    || name.startsWith("assets/bundled-project/")
                    || name.startsWith("assets/sample-projects/");
            if (!drop) {
                byte[] rec = new byte[recLen];
                System.arraycopy(tpl, off, rec, 0, recLen);
                keptCd.add(rec);
            }
            off += recLen;
        }

        cb.onProgress(35, "Đóng gói project…");
        List<byte[]> newCd = new ArrayList<>();
        long cdStart;
        try (OutputStream os = new BufferedOutputStream(new FileOutputStream(unsigned))) {
            os.write(tpl, 0, dataEnd);
            long pos = dataEnd;

            pos += writeEntry(os, "assets/bundled-project/scene.json", sceneJson, pos, newCd);
            if (orientation != null && !orientation.isEmpty()) {
                pos += writeEntry(os, "assets/bundled-project/orientation.txt", orientation.getBytes("UTF-8"), pos, newCd);
            }

            if (projectAssetsDir != null && projectAssetsDir.isDirectory()) {
                List<File> files = new ArrayList<>();
                walk(projectAssetsDir, files);
                int done = 0;
                for (File f : files) {
                    String rel = projectAssetsDir.toURI().relativize(f.toURI()).getPath();
                    byte[] data = readAll(f);
                    pos += writeEntry(os, "assets/bundled-project/assets/" + rel, data, pos, newCd);
                    done++;
                    if (files.size() > 4 && done % 4 == 0) {
                        cb.onProgress(35 + (int) (20.0 * done / files.size()), "Đóng gói assets…");
                    }
                }
            }

            cb.onProgress(60, "Ghi APK…");
            cdStart = pos;
            for (byte[] rec : keptCd) { os.write(rec); pos += rec.length; }
            for (byte[] rec : newCd) { os.write(rec); pos += rec.length; }
            long cdLen = pos - cdStart;
            int count = keptCd.size() + newCd.size();
            DataOutputStream d = new DataOutputStream(os);
            w32(d, EOCD_SIG);
            w16(d, 0); w16(d, 0);
            w16(d, count); w16(d, count);
            w32(d, cdLen);
            w32(d, cdStart);
            w16(d, 0);
            d.flush();
        }

        cb.onProgress(80, "Ký APK…");
        sign(unsigned, outApk, keystoreFile, storePass, keyAlias, keyPass);
        if (!unsigned.delete()) unsigned.deleteOnExit();
        cb.onProgress(100, "Xong");
        return new Result(outApk);
    }

    private static void sign(File in, File out, File keystore, String storePass, String alias, String keyPass) throws Exception {
        KeyStore ks = loadKeystore(keystore, storePass);
        PrivateKey key = (PrivateKey) ks.getKey(alias, keyPass.toCharArray());
        if (key == null) throw new IOException("Không tìm thấy key trong keystore");
        Certificate[] chain = ks.getCertificateChain(alias);
        List<X509Certificate> certs = new ArrayList<>();
        if (chain != null) for (Certificate c : chain) certs.add((X509Certificate) c);
        if (certs.isEmpty()) throw new IOException("Keystore thiếu certificate");

        ApkSigner.SignerConfig cfg = new ApkSigner.SignerConfig.Builder("NanoEngine", key, certs).build();
        ApkSigner signer = new ApkSigner.Builder(Collections.singletonList(cfg))
                .setInputApk(in)
                .setOutputApk(out)
                .setV1SigningEnabled(true)
                .setV2SigningEnabled(true)
                .setV3SigningEnabled(true)
                .build();
        signer.sign();
    }

    private static KeyStore loadKeystore(File file, String pass) throws Exception {
        char[] pw = pass.toCharArray();
        try {
            KeyStore ks = KeyStore.getInstance("PKCS12");
            try (FileInputStream in = new FileInputStream(file)) { ks.load(in, pw); }
            return ks;
        } catch (Exception ignored) {
            KeyStore ks = KeyStore.getInstance("JKS");
            try (FileInputStream in = new FileInputStream(file)) { ks.load(in, pw); }
            return ks;
        }
    }

    private static long writeEntry(OutputStream os, String name, byte[] data, long offset, List<byte[]> cd) throws IOException {
        byte[] nameB = name.getBytes("UTF-8");
        CRC32 crc = new CRC32();
        crc.update(data);

        Deflater def = new Deflater(Deflater.DEFAULT_COMPRESSION, true);
        def.setInput(data);
        def.finish();
        ByteArrayOutputStream comp = new ByteArrayOutputStream(Math.max(64, data.length / 2));
        byte[] buf = new byte[8192];
        while (!def.finished()) {
            int n = def.deflate(buf);
            comp.write(buf, 0, n);
        }
        def.end();
        byte[] cdata = comp.toByteArray();

        int flags = 0x0800; // UTF-8 names
        int method = 8;
        int time = 0, date = 0;

        ByteArrayOutputStream hb = new ByteArrayOutputStream(30 + nameB.length);
        DataOutputStream h = new DataOutputStream(hb);
        w32(h, LOC_SIG);
        w16(h, 20); w16(h, flags); w16(h, method);
        w16(h, time); w16(h, date);
        w32(h, crc.getValue());
        w32(h, cdata.length); w32(h, data.length);
        w16(h, nameB.length); w16(h, 0);
        h.write(nameB);
        os.write(hb.toByteArray());
        os.write(cdata);

        ByteArrayOutputStream cb = new ByteArrayOutputStream(46 + nameB.length);
        DataOutputStream c = new DataOutputStream(cb);
        w32(c, CD_SIG);
        w16(c, 20); w16(c, 20); w16(c, flags); w16(c, method);
        w16(c, time); w16(c, date);
        w32(c, crc.getValue());
        w32(c, cdata.length); w32(c, data.length);
        w16(c, nameB.length); w16(c, 0); w16(c, 0);
        w16(c, 0); w16(c, 0);
        w32(c, 0);
        w32(c, offset);
        c.write(nameB);
        cd.add(cb.toByteArray());

        return hb.size() + cdata.length;
    }

    private static void walk(File dir, List<File> out) {
        File[] kids = dir.listFiles();
        if (kids == null) return;
        for (File f : kids) {
            if (f.isDirectory()) walk(f, out);
            else out.add(f);
        }
    }

    private static int findEocd(byte[] b) {
        int min = Math.max(0, b.length - 22 - 65535);
        for (int i = b.length - 22; i >= min; i--) if (u32(b, i) == EOCD_SIG) return i;
        return -1;
    }

    private static boolean matches(byte[] b, int off, byte[] what) {
        if (off < 0 || off + what.length > b.length) return false;
        for (int i = 0; i < what.length; i++) if (b[off + i] != what[i]) return false;
        return true;
    }

    private static void w16(DataOutputStream d, int v) throws IOException {
        d.write(v & 0xff); d.write((v >>> 8) & 0xff);
    }

    private static void w32(DataOutputStream d, long v) throws IOException {
        d.write((int) (v & 0xff)); d.write((int) ((v >>> 8) & 0xff));
        d.write((int) ((v >>> 16) & 0xff)); d.write((int) ((v >>> 24) & 0xff));
    }

    private static int u16(byte[] b, int o) { return (b[o] & 0xff) | ((b[o + 1] & 0xff) << 8); }
    private static long u32(byte[] b, int o) { return (u16(b, o) | ((long) u16(b, o + 2) << 16)) & 0xffffffffL; }
    private static long u64(byte[] b, int o) { return u32(b, o) | (u32(b, o + 4) << 32); }

    private static byte[] readAll(File f) throws IOException {
        try (FileInputStream in = new FileInputStream(f)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream((int) Math.max(64, f.length()));
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }
}
