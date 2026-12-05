package id.lokalcbt.exam;

import java.net.URI;
import org.junit.Test;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

public class ServerAddressTest {
    @Test
    public void acceptsServerAddressesAndExamQrUrls() {
        assertEquals("http://192.168.1.10:8080/ujian/", ServerAddress.parse("192.168.1.10:8080").toString());
        assertEquals("https://school.lan/ujian/", ServerAddress.parse("HTTPS://SCHOOL.LAN:443/ujian").toString());
        assertEquals("http://[::1]:8080/ujian/", ServerAddress.parse("[::1]:8080").toString());
        assertEquals(URI.create("http://school.lan"), ServerAddress.origin(URI.create("http://school.lan:80/ujian/")));
    }

    @Test
    public void rejectsNonExamLinksAndCredentials() {
        for (String input : new String[] {
            "", "ftp://school.lan", "file:///ujian/", "school.lan:65536",
            "https://user:password@school.lan/", "http://school.lan/admin",
            "http://school.lan:/", "http://school.lan/?x=1", "http://school.lan/#exam"
        }) assertThrows(IllegalArgumentException.class, () -> ServerAddress.parse(input));
    }
}
