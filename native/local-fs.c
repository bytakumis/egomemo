#define _GNU_SOURCE
#define _DARWIN_C_SOURCE
#include <node_api.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <unistd.h>
#ifndef __APPLE__
#include <sys/syscall.h>
#endif

/* Resolve each directory with an already-open descriptor. Neither a leaf
 * symlink nor a concurrent replacement of an ancestor with one is followed. */
static int walk(const char *path) {
  if (path[0] != '/') { errno = EINVAL; return -1; }
  int fd = open("/", O_RDONLY | O_DIRECTORY | O_CLOEXEC);
  if (fd < 0 || path[1] == '\0') return fd;
  const char *cursor = path + 1;
  while (*cursor) {
    const char *slash = strchr(cursor, '/');
    size_t length = slash ? (size_t)(slash - cursor) : strlen(cursor);
    char component[4096];
    if (!length || length >= sizeof component ||
        (length == 1 && cursor[0] == '.') ||
        (length == 2 && cursor[0] == '.' && cursor[1] == '.')) {
      close(fd); errno = EINVAL; return -1;
    }
    memcpy(component, cursor, length);
    component[length] = '\0';
    int next = openat(fd, component, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    int error = errno;
    close(fd);
    if (next < 0) { errno = error; return -1; }
    fd = next;
    if (!slash) return fd;
    cursor = slash + 1;
  }
  close(fd); errno = EINVAL; return -1;
}

static bool name_ok(const char *name) {
  return *name && !strchr(name, '/') && strcmp(name, ".") && strcmp(name, "..");
}

static int open_parent(char *path, const char **leaf) {
  char *delimiter = strrchr(path, '/');
  if (!delimiter || !name_ok(delimiter + 1)) { errno = EINVAL; return -1; }
  *leaf = delimiter + 1;
  if (delimiter == path) return walk("/");
  *delimiter = '\0';
  return walk(path);
}

static bool regular(const struct stat *file) {
  return S_ISREG(file->st_mode) && file->st_nlink == 1;
}

static int stat_leaf(int dir, const char *leaf, struct stat *st) {
  if (fstatat(dir, leaf, st, AT_SYMLINK_NOFOLLOW) < 0) return -1;
  if (S_ISDIR(st->st_mode) || regular(st)) return 0;
  errno = EPERM;
  return -1;
}

static int open_file(int dir, const char *leaf, struct stat *value) {
  struct stat before;
  if (fstatat(dir, leaf, &before, AT_SYMLINK_NOFOLLOW)) return -1;
  if (!regular(&before)) { errno = EPERM; return -1; }
  int fd = openat(dir, leaf, O_RDONLY | O_NONBLOCK | O_CLOEXEC | O_NOFOLLOW);
  if (fd < 0) return -1;
  int result = fstat(fd, value);
  if (!result && regular(value) && before.st_ino == value->st_ino && before.st_dev == value->st_dev) return fd;
  int error = result ? errno : EPERM;
  close(fd);
  errno = error;
  return -1;
}

static int rename_atomic(int from, const char *source, int to, const char *target, bool exchange) {
#ifdef __APPLE__
  return renameatx_np(from, source, to, target, exchange ? RENAME_SWAP : RENAME_EXCL);
#else
  const unsigned flags = exchange ? 2u /* RENAME_EXCHANGE */ : 1u /* RENAME_NOREPLACE */;
  return (int)syscall(SYS_renameat2, from, source, to, target, flags);
#endif
}

static const char *error_code(int error) {
  switch (error) {
    case ENOENT: return "ENOENT";
    case EEXIST: return "EEXIST";
    case ENOTDIR: return "ENOTDIR";
    case EISDIR: return "EISDIR";
    case EPERM: return "EPERM";
    case EACCES: return "EACCES";
    case ELOOP: return "ELOOP";
    case EXDEV: return "EXDEV";
    case EINVAL: return "EINVAL";
    default: return "EIO";
  }
}

static napi_value fail(napi_env env, int error) {
  napi_throw_error(env, error_code(error), strerror(error));
  return NULL;
}

static bool arg_text(napi_env env, napi_value value, char out[4096]) {
  size_t length, copied;
  if (napi_get_value_string_utf8(env, value, NULL, 0, &length) != napi_ok || length >= 4096) return false;
  if (napi_get_value_string_utf8(env, value, out, 4096, &copied) != napi_ok) return false;
  return copied == length && strlen(out) == length;
}

static napi_value result_text(napi_env env, const char *text) {
  napi_value result;
  napi_create_string_utf8(env, text, NAPI_AUTO_LENGTH, &result);
  return result;
}

static napi_value open_path(napi_env env, napi_callback_info info) {
  size_t count = 2;
  napi_value argv[2], result;
  char path[4096];
  bool directory;
  napi_get_cb_info(env, info, &count, argv, NULL, NULL);
  if (count != 2 || !arg_text(env, argv[0], path) ||
      napi_get_value_bool(env, argv[1], &directory) != napi_ok) return fail(env, EINVAL);
  int fd;
  if (directory) {
    fd = walk(path);
  } else {
    const char *leaf;
    struct stat st;
    int dir = open_parent(path, &leaf);
    if (dir < 0) return fail(env, errno);
    fd = open_file(dir, leaf, &st);
    int error = errno;
    close(dir);
    errno = error;
  }
  if (fd < 0) return fail(env, errno);
  if (napi_create_int32(env, fd, &result) != napi_ok) { close(fd); return fail(env, EIO); }
  return result;
}

static napi_value list_path(napi_env env, napi_callback_info info) {
  size_t count = 2;
  napi_value argv[2], result;
  char path[4096];
  bool purge;
  napi_get_cb_info(env, info, &count, argv, NULL, NULL);
  if (count != 2 || !arg_text(env, argv[0], path) ||
      napi_get_value_bool(env, argv[1], &purge) != napi_ok) return fail(env, EINVAL);
  int fd = walk(path);
  if (fd < 0) return fail(env, errno);
  DIR *dir = fdopendir(fd);
  if (!dir) { int error = errno; close(fd); return fail(env, error); }
  napi_create_array(env, &result);
  uint32_t i = 0;
  struct dirent *entry;
  for (;;) {
    errno = 0;
    entry = readdir(dir);
    if (!entry) {
      int error = errno;
      closedir(dir);
      return error ? fail(env, error) : result;
    }
    if (!name_ok(entry->d_name)) continue;
    struct stat st;
    if (purge ? fstatat(fd, entry->d_name, &st, AT_SYMLINK_NOFOLLOW)
              : stat_leaf(fd, entry->d_name, &st)) continue;
    if (i >= 50000) { closedir(dir); napi_throw_error(env, "E2BIG", "フォルダに項目が多すぎます"); return NULL; }
    napi_value item, directory;
    napi_create_object(env, &item);
    napi_get_boolean(env, S_ISDIR(st.st_mode), &directory);
    napi_set_named_property(env, item, "name", result_text(env, entry->d_name));
    napi_set_named_property(env, item, "directory", directory);
    napi_set_element(env, result, i++, item);
  }
}

static napi_value directory_or_remove(napi_env env, napi_callback_info info) {
  size_t count = 1;
  void *operation;
  napi_value argv[1], result;
  char path[4096];
  napi_get_cb_info(env, info, &count, argv, NULL, &operation);
  if (count != 1 || !arg_text(env, argv[0], path)) return fail(env, EINVAL);
  const char *leaf;
  int fd = open_parent(path, &leaf);
  if (fd < 0) return fail(env, errno);
  int status;
  if (operation) {
    status = mkdirat(fd, leaf, 0700);
  } else {
    struct stat st;
    status = fstatat(fd, leaf, &st, AT_SYMLINK_NOFOLLOW);
    if (!status) status = unlinkat(fd, leaf, S_ISDIR(st.st_mode) ? AT_REMOVEDIR : 0);
  }
  int error = errno;
  close(fd);
  if (status) return fail(env, error);
  napi_get_undefined(env, &result);
  return result;
}

static napi_value move_path(napi_env env, napi_callback_info info) {
  size_t count = 2;
  napi_value argv[2], result;
  char a[4096], b[4096];
  napi_get_cb_info(env, info, &count, argv, NULL, NULL);
  if (count != 2 || !arg_text(env, argv[0], a) || !arg_text(env, argv[1], b)) return fail(env, EINVAL);
  const char *source, *target;
  int from = open_parent(a, &source);
  if (from < 0) return fail(env, errno);
  int to = open_parent(b, &target);
  if (to < 0) { int error = errno; close(from); return fail(env, error); }
  struct stat st;
  int status = stat_leaf(from, source, &st);
  if (!status) status = rename_atomic(from, source, to, target, false);
  int error = errno;
  if (!status) { (void)fsync(to); (void)fsync(from); }
  close(to);
  close(from);
  if (status) return fail(env, error);
  napi_get_undefined(env, &result);
  return result;
}

static bool same_file(struct stat a, struct stat b) {
#ifdef __APPLE__
  const struct timespec am = a.st_mtimespec, bm = b.st_mtimespec;
#else
  const struct timespec am = a.st_mtim, bm = b.st_mtim;
#endif
  return regular(&a) && regular(&b) && a.st_dev == b.st_dev && a.st_ino == b.st_ino &&
         a.st_size == b.st_size && am.tv_sec == bm.tv_sec && am.tv_nsec == bm.tv_nsec;
}

static bool matches(int fd, const unsigned char *bytes, size_t length, struct stat initial) {
  if (initial.st_size < 0 || (size_t)initial.st_size != length) return false;
  unsigned char block[16384];
  for (size_t offset = 0; offset < length;) {
    size_t remaining = length - offset;
    size_t amount = remaining < sizeof block ? remaining : sizeof block;
    ssize_t read_count = pread(fd, block, amount, (off_t)offset);
    if (read_count < 0 && errno == EINTR) continue;
    if (read_count <= 0 || memcmp(block, bytes + offset, (size_t)read_count)) return false;
    offset += (size_t)read_count;
  }
  struct stat next;
  return !fstat(fd, &next) && same_file(initial, next);
}

static int write_bytes(int fd, const unsigned char *bytes, size_t length) {
  size_t offset = 0;
  while (offset < length) {
    ssize_t written = write(fd, bytes + offset, length - offset);
    if (written < 0 && errno == EINTR) continue;
    if (written <= 0) { if (!written) errno = EIO; return -1; }
    offset += (size_t)written;
  }
  return fsync(fd);
}

static napi_value store_path(napi_env env, napi_callback_info info) {
  size_t count = 4, length, previous_length = 0;
  napi_value argv[4];
  napi_valuetype previous_type;
  void *bytes, *previous = NULL;
  char path[4096], temp[4096];
  napi_get_cb_info(env, info, &count, argv, NULL, NULL);
  if (count != 4 || !arg_text(env, argv[0], path) || !arg_text(env, argv[1], temp) || !name_ok(temp) ||
      napi_get_buffer_info(env, argv[2], &bytes, &length) != napi_ok ||
      napi_typeof(env, argv[3], &previous_type) != napi_ok) return fail(env, EINVAL);
  bool replace = previous_type != napi_null;
  if (replace && napi_get_buffer_info(env, argv[3], &previous, &previous_length) != napi_ok) return fail(env, EINVAL);
  const char *leaf;
  int dir = open_parent(path, &leaf);
  if (dir < 0) return fail(env, errno);
  int fd = -1, original = -1, error = 0;
  struct stat old, staged, current;
  const char *status = "written";
  bool cleanup = false;
  if (replace) {
    original = open_file(dir, leaf, &old);
    if (original < 0) {
      if (errno == ENOENT || errno == ELOOP || errno == EPERM) status = "conflict";
      else error = errno;
      goto done;
    }
    if (!matches(original, previous, previous_length, old)) { status = "conflict"; goto done; }
  }
  fd = openat(dir, temp, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
  if (fd < 0) { error = errno; goto done; }
  cleanup = true;
  if ((replace && fchmod(fd, old.st_mode & 0777)) || write_bytes(fd, bytes, length) || fstat(fd, &staged)) {
    error = errno;
    goto done;
  }
  if (replace && (stat_leaf(dir, leaf, &current) || !same_file(current, old))) {
    status = "conflict";
    goto done;
  }
  if (rename_atomic(dir, temp, dir, leaf, replace)) {
    if (replace && errno == ENOENT) status = "conflict";
    else error = errno;
    goto done;
  }
  if (!replace) { cleanup = false; goto done; }

  /* Inspect the displaced file. If a writer ran after our last comparison,
   * restore its inode. If someone also edited the new name, retain both. */
  if (stat_leaf(dir, temp, &current) || !same_file(current, old) ||
      !matches(original, previous, previous_length, old)) {
    status = "conflict";
    if (stat_leaf(dir, leaf, &current) || !same_file(current, staged) ||
        rename_atomic(dir, temp, dir, leaf, true)) {
      cleanup = false;
      status = "retained";
    }
  }
done:
  if (cleanup) (void)unlinkat(dir, temp, 0);
  if (fd >= 0) close(fd);
  if (original >= 0) close(original);
  (void)fsync(dir);
  close(dir);
  return error ? fail(env, error) : result_text(env, status);
}

static napi_value init(napi_env env, napi_value exports) {
  const napi_property_descriptor ops[] = {
    { .utf8name = "open", .method = open_path },
    { .utf8name = "list", .method = list_path },
    { .utf8name = "mkdir", .method = directory_or_remove, .data = (void *)1 },
    { .utf8name = "remove", .method = directory_or_remove },
    { .utf8name = "move", .method = move_path },
    { .utf8name = "store", .method = store_path },
  };
  napi_define_properties(env, exports, sizeof ops / sizeof ops[0], ops);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, init)
