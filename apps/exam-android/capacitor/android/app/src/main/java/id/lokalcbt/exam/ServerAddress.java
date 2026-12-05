package id.lokalcbt.exam;

import java.net.URI;
import java.util.Locale;

final class ServerAddress {
    private ServerAddress() {}

    static URI parse(String raw) {
        String address = raw.trim();
        URI input = URI.create(address.contains("://") ? address : "http://" + address);
        URI origin = origin(input);
        String path = input.getRawPath();
        if (input.getRawQuery() != null || input.getRawFragment() != null ||
            !(path.isEmpty() || path.equals("/") || path.equals("/ujian") || path.equals("/ujian/"))) {
            throw new IllegalArgumentException();
        }
        return origin.resolve("/ujian/");
    }

    static URI origin(URI input) {
        String scheme = input.getScheme();
        String host = input.getHost();
        int port = input.getPort();
        if (scheme == null || host == null || input.getRawUserInfo() != null ||
            port == 0 || port > 65535 || input.getRawAuthority().endsWith(":")) {
            throw new IllegalArgumentException();
        }
        scheme = scheme.toLowerCase(Locale.ROOT);
        if (!scheme.equals("http") && !scheme.equals("https")) throw new IllegalArgumentException();
        boolean defaultPort = (scheme.equals("http") && port == 80) || (scheme.equals("https") && port == 443);
        return URI.create(scheme + "://" + host.toLowerCase(Locale.ROOT) + (port < 0 || defaultPort ? "" : ":" + port));
    }
}
