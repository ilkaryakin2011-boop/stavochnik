package local.esportsarena.phone;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Arrays;
import java.util.Locale;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;
import org.json.JSONObject;

final class SyncStore {
    private static final String KEY = "arena-phone-profile-v1";
    private static final int LIMIT = 34_000_000;

    private static AtomicFile file(Context context) {
        return new AtomicFile(new File(context.getFilesDir(), "arena.vault"));
    }

    private static SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        KeyStore.Entry entry = store.getEntry(KEY, null);
        if (entry instanceof KeyStore.SecretKeyEntry) return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    static synchronized JSONObject read(Context context) throws Exception {
        AtomicFile file = file(context);
        if (!file.getBaseFile().exists()) return new JSONObject();
        byte[] data = file.readFully();
        if (data.length < 29 || data[0] != 1) throw new IllegalStateException("Локальная копия повреждена");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Arrays.copyOfRange(data, 1, 13)));
        return new JSONObject(new String(cipher.doFinal(data, 13, data.length - 13), StandardCharsets.UTF_8));
    }

    private static void write(Context context, JSONObject state) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        byte[] ciphertext = cipher.doFinal(state.toString().getBytes(StandardCharsets.UTF_8));
        AtomicFile file = file(context);
        FileOutputStream output = file.startWrite();
        try {
            output.write(1);
            output.write(cipher.getIV());
            output.write(ciphertext);
            file.finishWrite(output);
        } catch (Exception error) {
            file.failWrite(output);
            throw error;
        }
    }

    static synchronized void disconnect(Context context) {
        file(context).delete();
    }

    private static boolean overlayIp(String host) {
        String[] parts = host.split("\\.", -1);
        if (parts.length != 4 || !"100".equals(parts[0])) return false;
        int[] octets = new int[4];
        for (int i = 1; i < parts.length; i++) {
            if (!parts[i].matches("0|[1-9][0-9]{0,2}")) return false;
            octets[i] = Integer.parseInt(parts[i]);
            if (octets[i] > 255) return false;
        }
        return octets[1] >= 64 && octets[1] <= 127;
    }

    private static void pinCertificate(HttpsURLConnection http, String fingerprint) throws Exception {
        byte[] expected = new byte[32];
        for (int i = 0; i < expected.length; i++) expected[i] = (byte) Integer.parseInt(fingerprint.substring(i * 2, i * 2 + 2), 16);
        X509TrustManager verifier = new X509TrustManager() {
            @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
            @Override public void checkClientTrusted(X509Certificate[] certificates, String type) throws CertificateException {
                throw new CertificateException("Сертификаты клиента не используются");
            }
            @Override public void checkServerTrusted(X509Certificate[] certificates, String type) throws CertificateException {
                if (certificates == null || certificates.length != 1) throw new CertificateException("Неизвестный сертификат");
                X509Certificate certificate = certificates[0];
                certificate.checkValidity();
                try {
                    if (!MessageDigest.isEqual(expected, MessageDigest.getInstance("SHA-256").digest(certificate.getEncoded()))) {
                        throw new CertificateException("Отпечаток сертификата не совпадает");
                    }
                } catch (java.security.NoSuchAlgorithmException error) { throw new CertificateException(error); }
            }
        };
        SSLContext tls = SSLContext.getInstance("TLS");
        tls.init(null, new TrustManager[] { verifier }, null);
        http.setSSLSocketFactory(tls.getSocketFactory());
    }

    static JSONObject refresh(Context context, String input, String inputToken, String inputFingerprint) throws Exception {
        return exchange(context,input,inputToken,inputFingerprint,null);
    }

    static JSONObject changeFinance(Context context,String payload) throws Exception {
        JSONObject snapshot=read(context);
        if (!snapshot.optBoolean("financeWrite")) throw new IllegalStateException("Обновите приложение на ноутбуке и подключитесь через NetBird.");
        exchange(context,null,null,null,payload);
        return refresh(context,null,null,null);
    }

    private static JSONObject exchange(Context context,String input,String inputToken,String inputFingerprint,String payload) throws Exception {
        JSONObject previous = read(context);
        String oldUrl = previous.optString("url");
        String oldToken = previous.optString("token");
        String oldFingerprint = previous.optString("fingerprint");
        String url = input == null ? oldUrl : input.trim();
        String token = inputToken == null ? oldToken : inputToken.trim();
        String fingerprint = inputFingerprint == null ? oldFingerprint : inputFingerprint.trim().replaceAll("[:\\s]", "").toLowerCase(Locale.ROOT);
        if (url.isEmpty() || token.isEmpty()) throw new IllegalArgumentException("Сначала привяжите ноутбук");
        URI address;
        try { address = new URI(url); }
        catch (java.net.URISyntaxException error) { throw new IllegalArgumentException("Проверьте HTTPS-адрес ноутбука"); }
        String host = address.getHost();
        boolean tailscale = host != null && host.toLowerCase(Locale.ROOT).endsWith(".ts.net") &&
            (address.getPort() == -1 || address.getPort() == 443) && fingerprint.isEmpty();
        boolean netbird = host != null && overlayIp(host) && address.getPort() == 8964 && fingerprint.matches("[a-f0-9]{64}");
        if (!"https".equals(address.getScheme()) || (!tailscale && !netbird)
                || address.getUserInfo() != null || address.getQuery() != null || address.getFragment() != null
                || !address.getPath().matches("/?")
                || !token.matches("[A-Za-z0-9_-]{43}")) {
            throw new IllegalArgumentException("Проверьте HTTPS-адрес, код привязки и отпечаток для NetBird");
        }
        HttpsURLConnection http = (HttpsURLConnection) address.resolve(payload==null?"/v1/snapshot":"/v1/finance").toURL().openConnection();
        if (netbird) pinCertificate(http, fingerprint);
        http.setInstanceFollowRedirects(false);
        http.setUseCaches(false);
        http.setConnectTimeout(12000);
        http.setReadTimeout(18000);
        http.setRequestProperty("Authorization", "Bearer " + token);
        http.setRequestProperty("Accept", "application/json");
        JSONObject result;
        try {
            if(payload!=null){
                if(!netbird)throw new IllegalStateException("Для записи подключитесь через NetBird.");
                byte[] bytes=payload.getBytes(StandardCharsets.UTF_8);
                if(bytes.length>32768)throw new IllegalArgumentException("Слишком большая запись.");
                http.setRequestMethod("POST");
                http.setDoOutput(true);
                http.setRequestProperty("Content-Type","application/json");
                http.setFixedLengthStreamingMode(bytes.length);
                try(java.io.OutputStream out=http.getOutputStream()){out.write(bytes);}
            }
            int status = http.getResponseCode();
            if (status == 401) throw new IllegalStateException("Код отозван или введён неверно");
            if(payload!=null){
                if(status==200)return new JSONObject();
                if(status==409)throw new IllegalStateException("Запись изменилась или журнал занят. Обновите данные и повторите.");
                if(status==400)throw new IllegalStateException("Проверьте поля и выбранный счёт.");
                throw new IllegalStateException("Ноутбук не сохранил запись.");
            }
            if (status != 200) throw new IllegalStateException("Ноутбук не отдал данные");
            try (InputStream stream = http.getInputStream(); ByteArrayOutputStream buffer = new ByteArrayOutputStream()) {
                byte[] chunk = new byte[16384];
                for (int count; (count = stream.read(chunk)) != -1;) {
                    if (buffer.size() + count > LIMIT) throw new IllegalStateException("Размер журнала превышен");
                    buffer.write(chunk, 0, count);
                }
                result = new JSONObject(new String(buffer.toByteArray(), StandardCharsets.UTF_8));
            }
        } finally { http.disconnect(); }
        if (result.optInt("version") != 1 || result.optJSONObject("profile") == null
                || result.optLong("revision", -1) < 0) throw new IllegalStateException("Нет личного журнала на ноутбуке");
        synchronized (SyncStore.class) {
            JSONObject current = read(context);
            if (!oldUrl.equals(current.optString("url")) || !oldToken.equals(current.optString("token"))
                    || !oldFingerprint.equals(current.optString("fingerprint"))) {
                throw new IllegalStateException("Привязка изменилась во время синхронизации");
            }
            if (oldUrl.equals(url) && oldToken.equals(token) && oldFingerprint.equals(fingerprint)
                    && current.optLong("revision", -1) > result.optLong("revision")) {
                return current;
            }
            result.put("url", url).put("token", token).put("fingerprint", fingerprint).put("syncedAt", System.currentTimeMillis());
            write(context, result);
        }
        try { ScoreWidget.updateAll(context, result); }
        catch (RuntimeException error) { android.util.Log.w("ArenaSync", "Widget update failed", error); }
        return result;
    }
}
