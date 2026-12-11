//! The LSP base protocol: `Content-Length` headers, a blank line, then a JSON body.

use std::io::{self, BufRead, Read, Write};

/// Larger messages are skipped instead of buffered.
pub const MAX_MESSAGE: usize = 64 * 1024 * 1024;
const MAX_HEADER_LINE: u64 = 1024;

#[derive(Debug, PartialEq, Eq)]
pub enum Frame {
    Body(Vec<u8>),
    /// A message over `MAX_MESSAGE`; its body was read and discarded.
    Oversize(usize),
}

fn invalid(reason: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, reason.to_owned())
}

/// Reads the next message. `Ok(None)` is a clean end of stream between messages.
pub fn read_frame(reader: &mut impl BufRead) -> io::Result<Option<Frame>> {
    let mut length: Option<usize> = None;
    let mut line = Vec::new();
    let mut first = true;
    loop {
        line.clear();
        let read = reader
            .by_ref()
            .take(MAX_HEADER_LINE)
            .read_until(b'\n', &mut line)?;
        if read == 0 {
            return if first {
                Ok(None)
            } else {
                Err(io::ErrorKind::UnexpectedEof.into())
            };
        }
        first = false;
        if !line.ends_with(b"\n") {
            return Err(invalid("header line too long"));
        }
        let text = std::str::from_utf8(&line)
            .map_err(|_| invalid("header is not UTF-8"))?
            .trim_end_matches(['\r', '\n']);
        if text.is_empty() {
            break;
        }
        let (name, value) = text
            .split_once(':')
            .ok_or_else(|| invalid("malformed header"))?;
        if name.trim().eq_ignore_ascii_case("content-length") {
            let parsed = value
                .trim()
                .parse()
                .map_err(|_| invalid("bad Content-Length"))?;
            length = Some(parsed);
        }
    }
    let length = length.ok_or_else(|| invalid("missing Content-Length"))?;
    if length > MAX_MESSAGE {
        let skipped = io::copy(&mut reader.by_ref().take(length as u64), &mut io::sink())?;
        if skipped < length as u64 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        return Ok(Some(Frame::Oversize(length)));
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body)?;
    Ok(Some(Frame::Body(body)))
}

pub fn write_frame(writer: &mut impl Write, body: &[u8]) -> io::Result<()> {
    write!(writer, "Content-Length: {}\r\n\r\n", body.len())?;
    writer.write_all(body)?;
    writer.flush()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn frames(input: &[u8]) -> Vec<io::Result<Option<Frame>>> {
        let mut reader = Cursor::new(input.to_vec());
        let mut out = Vec::new();
        loop {
            let next = read_frame(&mut reader);
            let stop = !matches!(next, Ok(Some(_)));
            out.push(next);
            if stop {
                return out;
            }
        }
    }

    #[test]
    fn round_trips_messages() {
        let mut buf = Vec::new();
        write_frame(&mut buf, br#"{"a":1}"#).unwrap();
        write_frame(&mut buf, "{\"é\":2}".as_bytes()).unwrap();
        let mut reader = Cursor::new(buf);
        assert_eq!(
            read_frame(&mut reader).unwrap(),
            Some(Frame::Body(br#"{"a":1}"#.to_vec()))
        );
        assert_eq!(
            read_frame(&mut reader).unwrap(),
            Some(Frame::Body("{\"é\":2}".as_bytes().to_vec()))
        );
        assert_eq!(read_frame(&mut reader).unwrap(), None);
    }

    #[test]
    fn accepts_extra_headers_in_any_case() {
        let input = b"content-type: application/vscode-jsonrpc; charset=utf-8\r\nCONTENT-LENGTH: 2\r\n\r\n{}";
        let mut reader = Cursor::new(input.to_vec());
        assert_eq!(
            read_frame(&mut reader).unwrap(),
            Some(Frame::Body(b"{}".to_vec()))
        );
    }

    #[test]
    fn rejects_malformed_input() {
        for input in [
            &b"Content-Length: x\r\n\r\n"[..],
            b"nonsense\r\n\r\n",
            b"Content-Type: a\r\n\r\n{}",
            b"Content-Length: 10\r\n\r\n{}",
            b"Content-Length: 2\r\n",
        ] {
            assert!(frames(input).last().unwrap().is_err(), "{input:?}");
        }
        let long = [b"X-Long: ".as_slice(), &[b'a'; 2000], b"\r\n\r\n"].concat();
        assert!(frames(&long).last().unwrap().is_err());
    }

    #[test]
    fn skips_oversize_messages_and_keeps_reading() {
        let size = MAX_MESSAGE + 1;
        let mut input = format!("Content-Length: {size}\r\n\r\n").into_bytes();
        input.resize(input.len() + size, b' ');
        write_frame(&mut input, b"{}").unwrap();
        let mut reader = Cursor::new(input);
        assert_eq!(
            read_frame(&mut reader).unwrap(),
            Some(Frame::Oversize(size))
        );
        assert_eq!(
            read_frame(&mut reader).unwrap(),
            Some(Frame::Body(b"{}".to_vec()))
        );
    }
}
