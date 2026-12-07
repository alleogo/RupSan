const fs = require("fs");
const cloudinary = require("cloudinary").v2;

// Only real images and PDFs are stored. The file's first bytes are checked (the browser's stated type
// can be faked), so nothing like an HTML page can be uploaded and then served from our storage.
const FILE_TYPE_MESSAGE = "Upload an image (JPG, PNG, WEBP, GIF or HEIC) or a PDF.";
const kindOf = (head) => {
    const hex = head.toString("hex");
    if (head.slice(0, 5).toString() === "%PDF-") return "pdf";
    if (hex.startsWith("ffd8ff")) return "image";                                   // JPEG
    if (hex.startsWith("89504e470d0a1a0a")) return "image";                         // PNG
    if (head.slice(0, 4).toString() === "GIF8") return "image";                     // GIF
    if (head.slice(0, 4).toString() === "RIFF" && head.slice(8, 12).toString() === "WEBP") return "image";
    if (head.slice(4, 8).toString() === "ftyp" && /^(heic|heix|hevc|mif1|msf1|avif)/.test(head.slice(8, 12).toString())) return "image";
    return null;
};
const readHead = async (file) => {
    if (file.tempFilePath) {
        const fh = await fs.promises.open(file.tempFilePath, "r");
        try {
            const buf = Buffer.alloc(16);
            await fh.read(buf, 0, 16, 0);
            return buf;
        } finally {
            await fh.close();
        }
    }
    return Buffer.from(file.data || []).slice(0, 16);
};

const uploadImageToCloudinary = async (file, folder, height, quality) => {
    if (!kindOf(await readHead(file))) {
        throw Object.assign(new Error(FILE_TYPE_MESSAGE), { status: 400 });
    }
    try {
        console.log(`[Cloudinary Uploader] Starting upload - Folder: ${folder}, File size: ${(file.size / 1024 / 1024).toFixed(2)}MB`);
        // Configure lazily so env vars are always current at call time
        cloudinary.config({
            cloud_name: process.env.CLOUDINARY_NAME,
            api_key: process.env.CLOUDINARY_API_KEY,
            api_secret: process.env.CLOUDINARY_API_SECRET,
        });

        const options = { folder };
        if(height) options.height = height;
        if(quality) options.quality = quality;
        options.resource_type = "auto";

        let result;
        // Use upload_large for files > 10MB to bypass standard Cloudinary limits
        if (file.size && file.size > 10 * 1024 * 1024) {
            console.log(`[Cloudinary Uploader] Using upload_large for file > 10MB`);
            result = await cloudinary.uploader.upload_large(file.tempFilePath, options);
        } else {
            result = await cloudinary.uploader.upload(file.tempFilePath, options);
        }
        console.log(`[Cloudinary Uploader] Upload successful - Public ID: ${result.public_id}, URL: ${result.secure_url}`);
        return result;
    } catch (error) {
        console.error(`[Cloudinary Uploader] Upload failed for folder ${folder}: ${error.message}`);
        throw error;
    }
};
module.exports = uploadImageToCloudinary;
module.exports.FILE_TYPE_MESSAGE = FILE_TYPE_MESSAGE;
module.exports.kindOf = kindOf;
