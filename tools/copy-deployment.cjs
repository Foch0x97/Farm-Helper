const fs = require('node:fs');
const path = require('node:path');

/** Preserve pnpm's dependency graph while relocating a self-contained deployment. */
function copyDeployment(source, destination) {
    const root = fs.realpathSync(source);
    const target = path.resolve(destination);
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const selfLink = path.join('node_modules', '.pnpm', 'node_modules', manifest.name);
    const links = [];
    fs.cpSync(root, target, {
        recursive: true,
        filter(file) {
            if (!fs.lstatSync(file).isSymbolicLink()) return true;
            const resolved = fs.realpathSync(file);
            const relative = path.relative(root, resolved);
            if (path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`)) {
                if (path.relative(root, file) === selfLink) {
                    links.push({ file, resolved: root, relative: '' });
                    return false;
                }
                throw new Error(`部署依赖链接指向候选目录之外：${path.relative(root, file)} -> ${resolved}`);
            }
            links.push({ file, resolved, relative });
            return false;
        },
    });
    for (const link of links) {
        const output = path.join(target, path.relative(root, link.file));
        fs.mkdirSync(path.dirname(output), { recursive: true });
        if (fs.statSync(link.resolved).isDirectory()) {
            fs.symlinkSync(path.join(target, link.relative), output, 'junction');
        } else {
            fs.copyFileSync(link.resolved, output);
        }
    }
}

module.exports = { copyDeployment };
