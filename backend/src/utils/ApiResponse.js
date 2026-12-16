export class ApiResponse {
  /**
   * @param {number} statusCode
   * @param {unknown} data
   * @param {string} [message]
   */
  constructor(statusCode, data, message = 'Success') {
    this.statusCode = statusCode;
    this.success = statusCode < 400;
    this.message = message;
    this.data = data;
  }

  toJSON() {
    return {
      success: this.success,
      message: this.message,
      data: this.data,
    };
  }
}

export function sendSuccess(res, statusCode, data, message = 'Success') {
  return res.status(statusCode).json(new ApiResponse(statusCode, data, message).toJSON());
}

export default ApiResponse;
